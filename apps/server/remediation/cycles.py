"""Remediation rights derive from current follow-up grants and assignment periods."""
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.db.models import Exists, F, OuterRef, Subquery
from django.utils.timezone import now
from rest_framework import serializers as s

from access.api.engagements import Reason, UtcTime
from access.api.inputs import identifier
from access.mandates import bump, found, require
from access.models import Account, Authorization
from access.services import Denied, require_version
from findings.models import Finding, FindingDecision, Occurrence
from findings.queries import candidates
from knowledge.models import DeadlinePolicy
from .models import FollowupAssignment as Assignment, FollowupCycle as Cycle, RiskAcceptance


class CycleInput(s.Serializer):
    founding_occurrence_id = s.UUIDField()
    scope_key = s.CharField(max_length=96)
    policy_id = s.UUIDField(required=False)
    manual_reason = s.CharField(max_length=4000,required=False)
    due = UtcTime(required=False)


class Owner(Reason):
    role = s.ChoiceField(choices=["owner","reviewer"])
    account_id = s.UUIDField()
    permissions = s.ListField(child=s.CharField(max_length=80),min_length=1,max_length=8)


def permits(case,purpose,at):
    """The same client and every exact label must be covered by one grant."""
    return Authorization.objects.filter(client_id=case.client_id,client__active=True,purpose=purpose,
        revoked_at=None,starts_at__lte=at,ends_at__gt=at,scope__contains=case.scope_version.limits)


def scoped(actor):
    at = now()
    members = Assignment.objects.filter(cycle_id=OuterRef("pk"),ends_at=None,starts_at__lte=at,account__is_active=True)
    # Report risk separately. A grant never removes an open finding from the queue.
    risk = RiskAcceptance.objects.filter(cycle_id=OuterRef("pk"),ends_at__gt=at)
    granted = risk.filter(state="accepted",authority__authorization__revoked_at=None,
        authority__authorization__purpose="risk",authority__authorization__ends_at__gt=at)
    rows = Cycle.objects.select_related("finding").annotate(
        accepted_now=Exists(granted.filter(starts_at__lte=at)),
        accepted_later=Exists(granted.filter(starts_at__gt=at)),
        awaiting_risk=Exists(risk.filter(state="pending")),
        owner_assigned=Exists(members.filter(role="owner",account__role="analyst")),
        reviewer_assigned=Exists(members.filter(role="reviewer",account__role="reviewer")))
    if actor.role=="manager":
        return rows
    mine = members.filter(account=actor,role="owner" if actor.role=="analyst" else "reviewer")
    grant = Authorization.objects.filter(client_id=OuterRef("client_id"),client__active=True,
        purpose="followup",revoked_at=None,starts_at__lte=at,ends_at__gt=at,
        scope__contains=OuterRef("founding_occurrence__engagement__scope_version__limits"))
    return rows.annotate(period=Subquery(mine.values("pk")[:1])).filter(Exists(grant),period__isnull=False)


def view(row,live):
    status = "active" if row.accepted_now else "scheduled" if row.accepted_later else "pending" if row.awaiting_risk else "none"
    return dict(id=row.pk,risk_status=status,title=row.finding.title,finding_id=row.finding_id,scope_key=row.scope_key,state=row.state,version=row.version,
        current_due=row.current_due,original_due=row.original_due,period_id=getattr(row,"period",live.pk),
        number=row.number,founding_occurrence_id=row.founding_occurrence_id,policy_id=row.policy_id,
        manual_reason=row.manual_reason,owner_assigned=row.owner_assigned,reviewer_assigned=row.reviewer_assigned)


def assignment_view(row):
    return dict(id=row.pk,account_id=row.account_id,role=row.role,permissions=row.permissions["items"],
                starts_at=row.starts_at,ends_at=row.ends_at,version=row.version)


def authorized_cycle(request,pk):
    row = found(scoped(request.actor),pk=pk)
    if request.actor.role!="manager" and identifier(request,"X-Period-ID")!=row.period:
        raise Denied("forbidden")
    request.target = row
    return row


def detail(request,live,pk):
    from .verification import options
    row = authorized_cycle(request,pk)
    result = view(row,live)
    result.update(options(request.actor,row))
    if request.actor.role=="manager":
        from reviews.delivery import grant
        from evidence.models import Receipt
        case = row.founding_occurrence.engagement
        result["risk_grants"] = [grant(item) for item in permits(case,"risk",now()).order_by("-ends_at")]
        result["proofs"] = list(Receipt.objects.filter(engagement=case).order_by("number").values(
            "id","number","original_name"))
    return result


def required(case,actor):
    """Found cycles only on current, first-party evidence, never a merged alias alone."""
    rows,facts = candidates(case,{})
    primary = facts.filter(occurrence__finding_id=OuterRef("pk")).order_by("-created_at","pk")
    # The clock starts at confirmation. Opening the desk later must not reset it.
    decisions = FindingDecision.objects.filter(finding=OuterRef("pk"),after_values__verdict="confirmed").exclude(
        before_values__verdict="confirmed").order_by("-revision")
    rows = rows.filter(verdict="confirmed").annotate(founding=Subquery(primary.values("occurrence_id")[:1]),
        confirmed=Subquery(decisions.values("created_at")[:1]))
    current = {c.finding_id:c for c in scoped(actor).filter(
        founding_occurrence__engagement=case,closed_at=None)}
    # A confirmed return retains the original cycle identity across engagements.
    for cycle in tuple(current.values()):
        linked = cycle.founding_occurrence
        if linked.rule_release=="return-reference-v1":
            source = Occurrence.objects.get(pk=linked.source_key,engagement=case)
            current[source.finding_id] = cycle
    result = []
    for row in rows.order_by("pk"):
        cycle = current.get(row.pk)
        result.append(dict(finding_id=row.pk,title=row.display_title or row.title,severity=row.reported or "unknown",
            confirmed_at=row.confirmed or row.created_at,version=row.version,occurrence_id=row.founding,scope_key=str(case.pk),cycle_id=cycle.pk if cycle else None,
            owner_assigned=bool(cycle and cycle.owner_assigned),reviewer_assigned=bool(cycle and cycle.reviewer_assigned)))
    return result


def deadline(client,severity,instant,data):
    """Use the client's local civil time and skip weekends for weekday policies."""
    policy = DeadlinePolicy.objects.filter(client=client,effective_at__lte=instant).order_by(
        "-effective_at","-revision").first()
    if policy and severity in policy.rules:
        require(data.get("policy_id")==policy.pk and "manual_reason" not in data and "due" not in data,"policy_id")
        days = policy.rules[severity]
        date = instant.astimezone(ZoneInfo(policy.zone))
        while days:
            date += timedelta(days=1)
            if policy.calendar["kind"]=="calendar_days" or date.weekday()<5:
                days -= 1
        return date
    require("policy_id" not in data and data.get("manual_reason") and data.get("due",instant)>instant,"due")
    return data["due"]


def start(actor,pk,data,version):
    occurrence = found(Occurrence.objects.select_related("engagement__scope_version"),pk=data["founding_occurrence_id"],
                       finding_id=pk)
    case = occurrence.engagement
    finding = found(Finding.objects.select_for_update(),pk=pk,client_id=case.client_id)
    require_version(finding,version)
    at = now()
    require(case.status=="active" and permits(case,"followup",at).exists())
    need = next((r for r in required(case,actor) if r["finding_id"]==pk),None)
    require(need and not need["cycle_id"] and data["scope_key"]==need["scope_key"]
            and need["occurrence_id"]==occurrence.pk)
    require(not Cycle.objects.filter(finding=finding,scope_key=data["scope_key"]).exists())
    due = deadline(case.client,need["severity"],need["confirmed_at"],data)
    return Cycle.objects.create(client_id=case.client_id,finding=finding,number=1,starts_at=need["confirmed_at"],
        original_due=due,current_due=due,**{k:v for k,v in data.items() if k!="due"})


def assign(actor,pk,data,version):
    row = found(Cycle.objects.select_for_update(),pk=pk)
    require_version(row,version)
    at = now()
    case = row.founding_occurrence.engagement
    # Use one deterministic, currently valid follow-up grant, independent of assessment rights.
    permit = permits(case, "followup", at).order_by("-starts_at", "-revision", "pk").first()
    require(not row.closed_at and permit is not None)
    owner = data["role"]=="owner"
    require(data["permissions"]==(["submit"] if owner else ["verify"]),"permissions")
    person = found(Account.objects.select_for_update(),pk=data["account_id"],is_active=True,
                   role="analyst" if owner else "reviewer")
    active = Assignment.objects.filter(cycle=row,ends_at=None)
    require(not active.filter(account=person).exists())
    active.filter(role=data["role"]).update(ends_at=at,version=F("version")+1)
    member = Assignment.objects.create(cycle=row,client_id=row.client_id,assigned_by=actor,starts_at=at,
        **{**data,"permissions":{"items":data["permissions"]}})
    bump(row)
    return member, case, permit
