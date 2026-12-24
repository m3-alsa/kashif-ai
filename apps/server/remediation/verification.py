"""Independent evidence and return decisions. No write path to issued editions."""
from django.utils.timezone import now
from rest_framework import serializers as s

from access.api.engagements import Reason
from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require, visible
from access.services import Denied, recorded_write, require_version
from evidence.models import Receipt
from findings.models import Occurrence
from findings.queries import citations
from knowledge.models import DeadlinePolicy
from reviews.freeze import originals

from . import cycles, risks
from .expiry import revoke
from .models import FollowupAssignment, FollowupCycle, ReturnDecision, RiskAcceptance, Verification

CREATES = {"submitProof","confirmReturn"}
WRITES = CREATES | {"verifyProof"}


class ProofInput(s.Serializer):
    engagement_id = s.UUIDField()
    receipt_id = s.UUIDField()
    occurrence_id = s.UUIDField(required=False)
    comparison = s.CharField(max_length=4000)


class Ruling(Reason):
    proof_id = s.UUIDField()
    proof_version = s.IntegerField(min_value=1,max_value=9007199254740991)
    receipt_id = s.UUIDField()
    outcome = s.ChoiceField(choices=["verified","insufficient","rejected"])


class Return(Reason):
    new_occurrence_id = s.UUIDField()
    accepted = s.BooleanField()


def member(actor,period,action):
    if action=="submitProof":
        return risks.owner(actor,period)
    assignment = FollowupAssignment.objects.filter(pk=period,role="reviewer",account=actor,
        starts_at__lte=now(),ends_at=None,cycle_id__in=cycles.scoped(actor).values("pk")).first()
    if not assignment or actor.role!="reviewer" or assignment.permissions.get("items")!=["verify"]:
        raise Denied("forbidden")
    return assignment


def cases(actor,cycle):
    """Independent, current permission for the same client, limits and exclusions."""
    old = cycle.founding_occurrence.engagement
    return visible(actor).filter(client_id=cycle.client_id,status="active",
        scope_version__limits=old.scope_version.limits,
        scope_version__exclusions=old.scope_version.exclusions).exclude(pk=old.pk)


def source_ids(appearance):
    """Only currently applied citations may establish the new appearance."""
    return set(citations(appearance.engagement).filter(occurrence=appearance).values_list(
        "observation__reading__receipt_id",flat=True))


def baseline_ok(cycle):
    """Verify founding bytes without granting archive access to the follow-up actor."""
    founding = cycle.founding_occurrence
    if founding.rule_release=="return-reference-v1":
        founding = Occurrence.objects.get(pk=founding.source_key,engagement=founding.engagement)
    ids = source_ids(founding)
    return bool(ids) and not originals(founding.engagement,ids)


def matches(actor,cycle):
    return Occurrence.objects.filter(engagement_id__in=cases(actor,cycle).values("pk"),
        finding__definition_key=cycle.finding.definition_key,finding__location_key=cycle.finding.location_key,
        finding__archived_at=None,observed_at__gt=cycle.closed_at or cycle.starts_at,observed_at__lte=now(),
        batch__completeness="complete").select_related("engagement","batch","finding")


def usable(cycle,batch):
    return (batch.completeness=="complete" and batch.observed_at is not None
            and (cycle.closed_at or cycle.starts_at)<batch.observed_at<=now()
            and set(batch.coverage["items"])==set(cycle.founding_occurrence.engagement.scope_version.limits["items"]))


def options(actor,cycle):
    """Expose selectable records only within the caller's live assessment periods."""
    if actor.role=="analyst" and not cycle.closed_at:
        rows = Receipt.objects.filter(engagement_id__in=cases(actor,cycle).values("pk"),
            received_at__gt=cycle.starts_at).select_related("batch","engagement").order_by("-received_at")
        return dict(repair_sources=[dict(receipt_id=r.pk,engagement_id=r.engagement_id,
            reference=r.engagement.reference,filename=r.original_name,number=r.number,
            complete=usable(cycle,r.batch)) for r in rows])
    if actor.role=="reviewer" and cycle.closed_at and not ReturnDecision.objects.filter(
            closed_cycle=cycle,accepted=True).exists():
        periods = dict(cases(actor,cycle).values_list("pk","period"))
        return dict(return_sources=[dict(occurrence_id=r.pk,reference=r.engagement.reference,
            engagement_id=r.engagement_id,period_id=periods[r.engagement_id],finding_id=r.finding_id,
            batch=r.batch.reference_code,observed_at=r.observed_at) for r in matches(actor,cycle)
            if r.engagement_id in periods and usable(cycle,r.batch) and source_ids(r)])
    return {}


def proof_view(row,periods):
    data = dict(id=row.pk,version=row.version,receipt_id=row.receipt_id,occurrence_id=row.occurrence_id,
        submitted_by_id=row.submitted_by_id,outcome=row.outcome,reason=row.reason)
    if row.engagement_id in periods:
        data.update(comparison=row.comparison["text"],source_period=periods[row.engagement_id],
            filename=row.receipt.original_name,sha256=row.receipt.sha256,observed_at=row.receipt.batch.observed_at,
            complete=usable(row.cycle,row.receipt.batch) if not row.cycle.closed_at else row.comparison["complete"])
    return data


def listing(request,live,pk):
    cycle = cycles.authorized_cycle(request,pk)
    periods = {case.pk:getattr(case,"period",live.pk) for case in cases(request.actor,cycle)}
    rows = Verification.objects.filter(cycle=cycle).select_related("receipt__batch","cycle__founding_occurrence__engagement__scope_version")
    return rows,lambda row:proof_view(row,periods),str(getattr(cycle,"period",live.pk))


def submit(actor,cycle,data):
    require(cycle.state in ("open","in_progress"))
    case = found(cases(actor,cycle),pk=data["engagement_id"])
    receipt = found(Receipt.objects.select_related("batch"),pk=data["receipt_id"],engagement=case)
    require(receipt.received_at>cycle.starts_at and not originals(case,{receipt.pk}))
    occurrence = None
    if "occurrence_id" in data:
        occurrence = found(matches(actor,cycle),pk=data["occurrence_id"],engagement=case,finding=cycle.finding)
        require(receipt.pk in source_ids(occurrence))
    comparison = dict(text=data["comparison"],complete=usable(cycle,receipt.batch),sha256=receipt.sha256)
    proof = Verification.objects.create(client_id=cycle.client_id,cycle=cycle,finding=cycle.finding,
        submitted_by=actor,engagement=case,receipt=receipt,occurrence=occurrence,comparison=comparison)
    bump(cycle,state="pending_review")
    return proof


def review(actor,cycle,data,authority):
    require(cycle.state=="pending_review")
    proof = found(Verification.objects.select_for_update(),pk=data["proof_id"],cycle=cycle)
    require_version(proof,data["proof_version"])
    require(proof.outcome=="pending" and proof.submitted_by_id!=actor.pk and proof.receipt_id==data["receipt_id"])
    case = found(cases(actor,cycle),pk=proof.engagement_id)
    at = now()
    if data["outcome"]=="verified":
        # Absence alone is never an approval. Require a newer, human-attested record.
        require(proof.comparison["complete"] and usable(cycle,proof.receipt.batch)
                and proof.comparison["sha256"]==proof.receipt.sha256 and not originals(case,{proof.receipt_id}))
        require(not proof.occurrence_id and baseline_ok(cycle))
        # A matching applied observation in the proposed repair batch contradicts closure.
        conflict = citations(case).filter(batch=proof.receipt.batch,
            occurrence__finding__definition_key=cycle.finding.definition_key,
            occurrence__finding__location_key=cycle.finding.location_key)
        require(not conflict.exists())
        active = RiskAcceptance.objects.select_for_update().filter(cycle=cycle,state="accepted",ends_at__gt=at)
        for waiver in active:
            revoke(waiver,at,"Closed by verification "+str(proof.pk))
        bump(cycle,state="closed",closed_at=at)
    else:
        bump(cycle,state="in_progress")
    return bump(proof,reviewer=actor,authority=authority,decided_at=at,outcome=data["outcome"],reason=data["reason"])


def return_deadline(cycle,at):
    """Apply the current policy or carry forward the baseline duration, never an extension."""
    policy = DeadlinePolicy.objects.filter(client_id=cycle.client_id,effective_at__lte=at).order_by(
        "-effective_at","-revision").first()
    if policy and cycle.finding.severity in policy.rules:
        return cycles.deadline(cycle.client,cycle.finding.severity,at,{"policy_id":policy.pk}),policy,None
    return at+(cycle.original_due-cycle.starts_at),None,"Baseline duration of cycle "+str(cycle.number)


def confirm(actor,cycle,data,authority):
    require(cycle.closed_at and not ReturnDecision.objects.filter(closed_cycle=cycle,accepted=True).exists())
    candidate = found(matches(actor,cycle),pk=data["new_occurrence_id"])
    ids = source_ids(candidate)
    require(ids and usable(cycle,candidate.batch) and not originals(candidate.engagement,ids))
    require(not ReturnDecision.objects.filter(new_occurrence__source_key=str(candidate.pk),accepted=True).exists())
    # Original finding keys include the engagement. Bind the human decision to a
    # historical reference without copying observations into the new case's counts.
    linked = candidate
    if candidate.finding_id!=cycle.finding_id:
        linked,_ = Occurrence.objects.get_or_create(finding_id=cycle.finding_id,batch=candidate.batch,
            defaults=dict(client_id=cycle.client_id,engagement=candidate.engagement,observed_at=candidate.observed_at,
                source_key=str(candidate.pk),rule_release="return-reference-v1",basis={"source":str(candidate.pk)}))
        require(linked.source_key==str(candidate.pk))
    next_cycle = None
    if data["accepted"]:
        due,policy,manual = return_deadline(cycle,candidate.observed_at)
        next_cycle = FollowupCycle.objects.create(client_id=cycle.client_id,finding=cycle.finding,
            founding_occurrence=linked,scope_key=cycle.scope_key,number=cycle.number+1,state="open",
            starts_at=candidate.observed_at,original_due=due,current_due=due,policy=policy,manual_reason=manual)
    return ReturnDecision.objects.create(client_id=cycle.client_id,finding=cycle.finding,scope_key=cycle.scope_key,
        closed_cycle=cycle,new_occurrence=linked,accepted=data["accepted"],new_cycle=next_cycle,
        authority=authority,reason=data["reason"])


def write(request,live,action,pk):
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    key = identifier(request,"Idempotency-Key")
    assignment = member(request.actor,identifier(request,"X-Period-ID"),action)
    if assignment.cycle_id!=pk:
        raise Denied("forbidden")
    cycle = found(FollowupCycle.objects.select_for_update(),pk=pk)
    schema = {"submitProof":ProofInput,"verifyProof":Ruling,"confirmReturn":Return}[action]
    data = payload(request,action,schema)

    def apply():
        require_version(cycle,version)
        at = now()
        grant = cycles.permits(cycle.founding_occurrence.engagement,"followup",at).order_by("-ends_at").first()
        require(grant)
        context = risks.authority(request,action,cycle,grant,at,assignment)
        if action=="submitProof":
            return submit(request.actor,cycle,data)
        if action=="verifyProof":
            return review(request.actor,cycle,data,context)
        return confirm(request.actor,cycle,data,context)

    model = ReturnDecision if action=="confirmReturn" else Verification
    result = recorded_write(request,assignment,action,key,version,data,model,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    if action=="confirmReturn":
        return dict(decision_id=result.pk,new_cycle_id=result.new_cycle_id)
    return proof_view(result,{c.pk:c.period for c in cases(request.actor,cycle)})
