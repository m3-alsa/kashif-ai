"""Decisions keep the original deadline, evidence and requester separately attributable."""
from django.db.models import OuterRef, Q, Subquery
from django.utils.timezone import now
from rest_framework import serializers as s

from access.api.engagements import Reason, UtcTime
from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require
from access.models import DecisionContext, RequestRecord
from access.services import Denied, recorded_write, require_version
from reviews.freeze import originals

from . import cycles
from .models import Verification, ReturnDecision, DueChange, FollowupAssignment, FollowupCycle, RiskAcceptance

PAGES = {"risks","history","proofs"}
CREATES = {"reviseDue","requestRisk"}
WRITES = CREATES | {"decideRisk","revokeRisk"}


class Deadline(Reason):
    revised_due = UtcTime()


class Proposal(Reason):
    starts_at = UtcTime()
    ends_at = UtcTime()


class Decision(Reason):
    authorization_id = s.UUIDField()
    proof_ref = s.UUIDField(required=False)
    state = s.ChoiceField(choices=["accepted","rejected"])


def owner(actor,period):
    """Also authorize status and replay requests against the current interval."""
    member = FollowupAssignment.objects.filter(pk=period,account=actor,ends_at=None,role="owner",
        starts_at__lte=now(),cycle_id__in=cycles.scoped(actor).values("pk")).first()
    if not member or actor.role!="analyst" or member.permissions.get("items")!=["submit"]:
        raise Denied("forbidden")
    return member


def authorized(grant,at):
    return grant.purpose=="risk" and not grant.revoked_at and grant.starts_at<=at<grant.ends_at


def risk_view(row):
    at = now()
    status = row.state
    if status=="accepted":
        if at>=row.ends_at:
            status = "expired"
        elif not authorized(row.authority.authorization,at):
            status = "suspended"
        else:
            status = "scheduled" if at<row.starts_at else "active"
    return dict(id=row.pk,state=row.state,effective=status,version=row.version,reason=row.reason,
        starts_at=row.starts_at,ends_at=row.ends_at,decision_reason=row.decision_reason,
        decided_at=row.decided_at,revoked_at=row.revoked_at,revoke_reason=row.revoke_reason)


def history(cycle,manager):
    """Use committed actions for stable pagination across unlike records, excluding replays."""
    proofs = Verification.objects.filter(cycle=cycle)
    returns = ReturnDecision.objects.filter(Q(closed_cycle=cycle)|Q(new_cycle=cycle))
    changes = DueChange.objects.filter(cycle=cycle)
    risks = RiskAcceptance.objects.filter(cycle=cycle)
    assignments = FollowupAssignment.objects.filter(cycle=cycle)
    events = (Q(action__in=["submitProof","verifyProof"],result_ref__in=proofs.values("pk")) |
              Q(action="confirmReturn",result_ref__in=returns.values("pk")) |
              Q(action="assignCycle",result_ref__in=assignments.values("pk")) |
              Q(action="reviseDue",result_ref__in=changes.values("pk")) |
              Q(action__in=["requestRisk","decideRisk","revokeRisk"],result_ref__in=risks.values("pk")))
    change = changes.filter(pk=OuterRef("result_ref"))
    rows = RequestRecord.objects.filter(events,state="committed").select_related("actor").annotate(
        previous=Subquery(change.values("previous_due")),revised=Subquery(change.values("revised_due")),
        explanation=Subquery(change.values("reason")))
    def project(row):
        kind = {"assignCycle":"assignment","reviseDue":"due","submitProof":"verification",
                "verifyProof":"verification","confirmReturn":"return"}.get(row.action,"risk")
        item = dict(kind=kind,action=row.action,occurred_at=row.finished_at,reference_id=row.result_ref)
        if manager:
            item.update(actor_name=row.actor.display_name)
        if kind=="due":
            item.update(previous_due=row.previous,revised_due=row.revised,reason=row.explanation)
        return item
    return rows,project


def listing(request,live,action,pk):
    if action=="proofs":
        from .verification import listing as proofs
        return proofs(request,live,pk)
    cycle = cycles.authorized_cycle(request,pk)
    term = str(getattr(cycle,"period",live.pk))
    if action=="risks":
        return RiskAcceptance.objects.filter(cycle=cycle).select_related("authority__authorization"),risk_view,term
    return *history(cycle,request.actor.role=="manager"),term


def authority(request,action,cycle,grant,at,member=None):
    case = cycle.founding_occurrence.engagement
    context = DecisionContext.objects.create(actor=request.actor,actor_role=request.actor.role,
        client_id=cycle.client_id,engagement=case,scope_version_id=case.scope_version_id,
        authorization=grant,action=action,decided_at=at,followup_assignment_id=member.pk if member else None)
    request.decision_context_id = context.pk
    return context


def change(request,action,cycle,version,data,member):
    require_version(cycle,version)
    at = now()
    grant = cycles.permits(cycle.founding_occurrence.engagement,"followup",at).order_by("-ends_at").first()
    require(grant and not cycle.closed_at)
    if action=="reviseDue":
        due = data["revised_due"]
        require(due>cycle.starts_at and due!=cycle.current_due,"revised_due")
        revision = DueChange.objects.filter(cycle=cycle).count()+1
        record = DueChange.objects.create(client_id=cycle.client_id,cycle=cycle,revision=revision,
            authority=authority(request,action,cycle,grant,at),previous_due=cycle.current_due,**data)
        bump(cycle,current_due=due)
        return record
    require(at<data["starts_at"]<data["ends_at"],"ends_at")
    authority(request,action,cycle,grant,at,member)
    return RiskAcceptance.objects.create(cycle=cycle,client_id=cycle.client_id,finding_id=cycle.finding_id,
        requester=request.actor,scope_key=cycle.scope_key,**data)


def decide(request,action,cycle,row,version,data):
    require_version(row,version)
    at = now()
    require(row.requester_id!=request.actor.pk)
    if action=="revokeRisk":
        require(row.state=="accepted" and at<row.ends_at)
        from .expiry import revoke
        return revoke(row,at,data["reason"])
    case = cycle.founding_occurrence.engagement
    require(not cycle.closed_at and row.state=="pending")
    grant = cycles.permits(case,"risk",at).filter(pk=data["authorization_id"]).first()
    require(grant)
    proof = data.get("proof_ref")
    if data["state"]=="accepted":
        require(proof,"proof_ref")
        require(row.ends_at<=grant.ends_at and not originals(case,{proof}))
        overlap = RiskAcceptance.objects.filter(finding_id=row.finding_id,scope_key=row.scope_key,
            state="accepted",starts_at__lt=row.ends_at,ends_at__gt=row.starts_at)
        require(not overlap.exists())
        at = now()
        require(at<=row.starts_at)
    else:
        require(not proof,"proof_ref")
    require(authorized(grant,at))
    return bump(row,approver=request.actor,decided_at=at,state=data["state"],proof_ref=proof,
        authority=authority(request,action,cycle,grant,at),decision_reason=data["reason"])


def write(request,live,action,pk):
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    key = identifier(request,"Idempotency-Key")
    schema = {"reviseDue":Deadline,"requestRisk":Proposal,"decideRisk":Decision,"revokeRisk":Reason}[action]
    data = payload(request,action,schema)
    if action=="requestRisk":
        live = owner(request.actor,identifier(request,"X-Period-ID"))
        if live.cycle_id!=pk:
            raise Denied("forbidden")

    def apply():
        if action in CREATES:
            cycle = found(FollowupCycle.objects.select_for_update(),pk=pk)
            return change(request,action,cycle,version,data,live)
        risk = found(RiskAcceptance.objects.select_for_update(),pk=pk)
        cycle = FollowupCycle.objects.select_for_update().get(pk=risk.cycle_id)
        return decide(request,action,cycle,risk,version,data)

    model = DueChange if action=="reviseDue" else RiskAcceptance
    result = recorded_write(request,live,action,key,version,data,model,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    if action=="reviseDue":
        return cycles.view(cycles.scoped(request.actor).get(pk=pk),live)
    return risk_view(result)
