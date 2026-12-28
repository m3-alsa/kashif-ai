"""Manager handover. Delivery is final even when an independent closure request fails."""
from uuid import UUID

from django.db.models import F
from django.utils.timezone import now
from rest_framework import serializers as s

from access.api.engagements import Reason, UtcTime, project
from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require, valid_at
from access.models import Assignment, DecisionContext, Engagement, RequestRecord
from access.services import Denied, record_authority, recorded_write, require_version
from evidence.custody import vault
from remediation import cycles
from workflow.models import Job

from .models import Delivery, Report, ReportVersion

PAGES = {"deliveries","reportTrace","cycles","cycleAssignments"}
READS = {"readiness","deliveryPreview","cycle"}
CREATES = {"deliver","startCycle","assignCycle"}
WRITES = CREATES | {"closeEngagement"}


class Receipt(s.Serializer):
    authorization_id = s.UUIDField()
    report_version_id = s.UUIDField()
    sha256 = s.RegexField(r"^[0-9a-f]{64}$")
    pdf_sha256 = s.RegexField(r"^[0-9a-f]{64}$",required=False)
    recipient_ref = s.CharField(max_length=180)
    receipt_ref = s.CharField(max_length=160)
    requested_at = UtcTime()
    available_at = UtcTime()
    received_at = UtcTime()


def receipt(row):
    return dict(id=row.pk,report_version_id=row.report_version_id,recipient_ref=row.recipient_ref,
        requested_at=row.requested_at,available_at=row.available_at,received_at=row.received_at,
        sha256=row.sha256,receipt_ref=row.receipt_ref,
        **({"pdf_sha256":row.pdf_sha256} if row.pdf_sha256 else {}))


def grant(row):
    return dict(id=row.pk,contract_ref=row.contract_ref,revision=row.revision,purpose=row.purpose,
        starts_at=row.starts_at,ends_at=row.ends_at,revoked_at=row.revoked_at,
        recipient_ref=row.recipient_ref,version=row.version)


def listing(request,live,action,pk):
    if action=="cycles":
        return cycles.scoped(request.actor),lambda r:cycles.view(r,live),str(live.pk)
    if action=="cycleAssignments":
        cycle = found(cycles.Cycle.objects,pk=pk)
        return cycles.Assignment.objects.filter(cycle=cycle),cycles.assignment_view,str(cycle.version)
    report = found(Report.objects,pk=pk)
    rows = Delivery.objects.filter(report_version__report=report)
    if action=="deliveries":
        return rows,receipt,str(report.version)
    # Expose only receipt events for the exact edition and currently authorized recipient.
    try:
        permit,edition = (UUID(request.GET.get(k,"")) for k in ("authorization_id","version_id"))
    except ValueError:
        raise Denied("invalid",400) from None
    auth = found(cycles.permits(report.engagement,"delivery",now()),pk=permit)
    found(ReportVersion.objects,pk=edition,report=report)
    rows = rows.filter(authorization=auth,report_version_id=edition,recipient_ref=auth.recipient_ref)
    def trace(row):
        return dict(edition_id=edition,action="delivery_received",occurred_at=row.received_at,
                    role="manager",reference_id=row.pk)
    return rows,trace,str(permit)+str(edition)


def readiness(case,actor):
    """Recompute closure from live grants and independent assignments under the write lock."""
    closure,activation,needs = [],[],[]
    def problem(code,message):
        return dict(code=code,path="/"+code,message=message)
    at = now()
    if case.status=="draft":
        if not case.scope_version_id or not valid_at(case.scope_version.authorization,at):
            activation.append(problem("scope","Select a current assessment authorization."))
        if not case.dictionary_version_id or case.dictionary_version.state!="published":
            activation.append(problem("dictionary","Select a published dictionary."))
        if not case.starts_at or not case.ends_at or not case.starts_at<=at<case.ends_at:
            activation.append(problem("window","Check the assessment dates."))
        for role in ("analyst","reviewer"):
            if not Assignment.objects.filter(engagement=case,role=role,ends_at=None,account__is_active=True).exists():
                activation.append(problem(role,"Assign an active "+role+"."))
    if case.status!="active" or not case.client.active:
        closure.append(problem("status","An active engagement and client are required."))
    else:
        if not Delivery.objects.filter(engagement=case,report_version__replaced_at=None).exists():
            closure.append(problem("delivery","Record receipt of the current edition."))
        if Job.objects.filter(engagement_id=case.pk,state__in=["queued","leased","waiting","reconcile"]).exists():
            closure.append(problem("jobs","Resolve outstanding operations before closing."))
        needs = cycles.required(case,actor)
        if needs and not cycles.permits(case,"followup",at).exists():
            closure.append(problem("grant","Register a follow-up authorization covering this engagement."))
    missing = [r["finding_id"] for r in needs if not (r["owner_assigned"] and r["reviewer_assigned"])]
    if missing:
        closure.append(problem("assignments","Assign both roles for every open confirmed finding."))
    return dict(version=case.version,activation_issues=activation,closure_issues=closure,
                missing_followups=missing,required=needs)


def read(request,live,action,pk):
    if action=="cycle":
        return cycles.detail(request,live,pk)
    if action=="readiness":
        request.target = found(Engagement.objects,pk=pk)
        return readiness(request.target,request.actor)
    edition = request.target = found(ReportVersion.objects,report_id=pk,replaced_at=None)
    eligible = cycles.permits(edition.engagement,"delivery",now()).order_by("contract_ref","-revision")
    return dict(report_version_id=edition.pk,sha256=edition.sha256,
                grants=[grant(r) for r in eligible] if edition.engagement.status in ("active","closed") else [])


def deliver(request,live,pk,key,version,data):
    report = found(Report.objects.select_for_update(),pk=pk)
    require_version(report,version)
    case = report.engagement
    require(case.status in ("active","closed"))
    edition = ReportVersion.objects.filter(pk=data["report_version_id"],report=report,replaced_at=None).first()
    require(edition and edition.sha256==data["sha256"])
    permit = cycles.permits(case,"delivery",now()).select_for_update().filter(
        pk=data["authorization_id"],recipient_ref=data["recipient_ref"]).first()
    require(permit and max(permit.starts_at,edition.issued_at)<=data["requested_at"]<=data["available_at"]
            <=data["received_at"]<=now())
    require(not Delivery.objects.filter(report_version=edition,recipient_ref=permit.recipient_ref,
                                        receipt_ref=data["receipt_ref"]).exists())
    status,_,_ = vault().inspect("report",edition.storage_key,edition.sha256)
    if status!="verified":
        raise Denied("file_unavailable",409)
    if "pdf_sha256" in data:
        from .models import ReportPdf
        from .pdf import checked_bytes
        from .reports import authorized
        if not authorized(case):
            raise Denied("forbidden")
        pdf = ReportPdf.objects.filter(edition=edition).first()
        require(pdf and pdf.created_at<=data["available_at"])
        checked_bytes(pdf,data["pdf_sha256"])
        request.audit_reason = pdf.sha256
    at = now()
    require(at<permit.ends_at)
    authority = DecisionContext.objects.create(actor=request.actor,actor_role="manager",client=case.client,
        engagement=case,scope_version_id=case.scope_version_id,authorization=permit,action="deliver",decided_at=at)
    request.decision_context_id = authority.pk
    record = RequestRecord.objects.get(actor=request.actor,period_key=live.pk,action="deliver",request_key=key)
    return Delivery.objects.create(client=case.client,engagement=case,authority=authority,request=record,**data)


def close(actor,pk,version):
    case = found(Engagement.objects.select_for_update(),pk=pk)
    require_version(case,version)
    require(not readiness(case,actor)["closure_issues"])
    at = now()
    Assignment.objects.filter(engagement=case,ends_at=None).update(ends_at=at,version=F("version")+1)
    return bump(case,status="closed",closed_at=at)


def write(request,live,action,pk):
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    key = identifier(request,"Idempotency-Key")
    schema,model = {"deliver":(Receipt,Delivery),"closeEngagement":(Reason,Engagement),
                    "startCycle":(cycles.CycleInput,cycles.Cycle),
                    "assignCycle":(cycles.Owner,cycles.Assignment)}[action]
    data = payload(request,action,schema)

    def apply():
        if action=="deliver":
            return deliver(request,live,pk,key,version,data)
        if action=="closeEngagement":
            return close(request.actor,pk,version)
        if action=="startCycle":
            return cycles.start(request.actor,pk,data,version)
        member, case, permit = cycles.assign(request.actor,pk,data,version)
        record_authority(request, action, case, permit.pk, member.starts_at)
        return member

    result = recorded_write(request,live,action,key,version,data,model,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    if action=="deliver":
        return receipt(result)
    if action=="closeEngagement":
        return project(result,live)
    if action=="startCycle":
        return cycles.view(cycles.scoped(request.actor).get(pk=result.pk),live)
    return dict(id=result.pk,version=result.version)
