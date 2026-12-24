"""Access checks and revision boundaries for the manual report editor."""
from uuid import UUID, uuid4

from django.db.models import OuterRef, Subquery
from django.http import HttpResponse
from django.utils.http import content_disposition_header
from django.utils.timezone import now
from rest_framework import serializers

from access.api.inputs import identifier, json_body, number, payload
from access.mandates import bump, found, require, valid_at, visible, readable
from access.models import Assignment, RequestRecord
from access.services import Denied, recorded_write, require_version
from evidence.custody import event, vault
from workflow.models import Job

from .models import Recommendation, Report, ReportVersion, SnapshotItem
from .report_data import content, editor, preview

WRITES = {"editReport","issueReport"}
READS = {"editor","reportPreview","reportFile"}
PAGES = {"reports","editions"}
OWNER = "report.word"
MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


class ActionInput(serializers.Serializer):
    item_id = serializers.UUIDField()
    body = serializers.CharField(max_length=4000)
    provenance = serializers.ChoiceField(choices=["manual"])


class EditInput(serializers.Serializer):
    working_text = serializers.CharField(max_length=50000)
    recommendations = ActionInput(many=True,max_length=500)


class PublicationInput(serializers.Serializer):
    template_release = serializers.CharField(max_length=64)
    preview_digest = serializers.RegexField(r"^[0-9a-f]{64}$")


def context(request,live,action,pk):
    cases = readable(request.actor) if action in ("reports","editions","reportFile") else visible(request.actor)
    case = found(cases,**({"pk":pk} if action=="reports" else {"report__id":pk}))
    period = getattr(case,"period",live.pk)
    if identifier(request,"X-Period-ID")!=period:
        raise Denied("forbidden")
    request.target = case
    return case,period


def listing(request,live,action,pk):
    case,period = context(request,live,action,pk)
    if action=="reports":
        current = ReportVersion.objects.filter(report_id=OuterRef("pk"),replaced_at=None)
        rows = Report.objects.filter(engagement=case).select_related("decision").annotate(
            current_id=Subquery(current.values("id")[:1]))
        return rows,report_view,str(period)
    rows = ReportVersion.objects.filter(report_id=pk,engagement=case)
    return rows,edition_view,str(period)


def report_view(row):
    return dict(id=row.pk,reference=row.reference,version=row.version,decision_id=row.decision_id,
                current_id=row.current_id,correction_id=None,snapshot_id=row.decision.snapshot_id)


def edition_view(row):
    return dict(id=row.pk,revision=row.revision,sha256=row.sha256,
                issued_at=row.issued_at,replaced_at=row.replaced_at)


def authorized(case):
    """Manager visibility includes history, but file access needs an unexpired mandate."""
    instant = now()
    if case.status=="closed":
        return case.client.active and case.scope_version.authorization.revoked_at is None
    return (case.client.active and case.status=="active" and case.starts_at<=instant<case.ends_at and
            valid_at(case.scope_version.authorization,instant))


def read(request,live,action,pk):
    case,_ = context(request,live,action,pk)
    row = request.target = found(Report.objects.all(),pk=pk,engagement=case)
    if action=="editor":
        return response_editor(row)
    if action=="reportPreview":
        return preview(row,content(row))
    try:
        version_id = UUID(request.GET.get("version_id",""))
    except ValueError:
        raise Denied("invalid",400) from None
    edition = found(ReportVersion.objects.all(),pk=version_id,report=row,replaced_at=None)
    if not authorized(case):
        raise Denied("forbidden")
    status,_,data = vault().inspect("report",edition.storage_key,edition.sha256)
    if status!="verified":
        raise Denied("file_unavailable",409)
    # Authorize the measured bytes just before release, including manager access.
    if not authorized(context(request,live,action,pk)[0]):
        raise Denied("forbidden")
    request.target = edition
    response = HttpResponse(data,content_type=MIME)
    response["Content-Disposition"] = content_disposition_header(True,f"{row.reference}-r{edition.revision}.docx")
    response["Cache-Control"] = "private, no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response


def response_editor(row):
    from .assistance import status
    return dict(editor(row),assistant=status())


def edit_input(request):
    raw = json_body(request)
    require(set(raw)=={"working_text","recommendations"} and type(raw["recommendations"]) is list,"recommendations")
    require(len(raw["recommendations"])<=500,"recommendations")
    for entry in raw["recommendations"]:
        require(isinstance(entry,dict) and set(entry)=={"item_id","body","provenance"}
                and all(type(v) is str for v in entry.values()),"recommendations")
    for text in [raw["working_text"],*(entry["body"] for entry in raw["recommendations"])]:
        require(isinstance(text,str) and all(c in "\n\t\r" or
                (ord(c)>=32 and not 0xd800<=ord(c)<=0xdfff and c not in "\uffff\ufffe") for c in text),"working_text")
    form = EditInput(data=raw)
    require(form.is_valid(),"recommendations")
    return form.validated_data


def save(actor,row,data):
    """Write a revision of the selection. Never repoint an old recommendation."""
    notes = data["recommendations"]
    ids = {n["item_id"] for n in notes}
    snapshot_id = row.decision.snapshot_id
    require(len(ids)==len(notes) and
            SnapshotItem.objects.filter(snapshot_id=snapshot_id,pk__in=ids).count()==len(ids),"recommendations")
    # Autosaving the summary must not duplicate unchanged recommendations.
    prior = (row.working_text or {}).get("recommendations",[])
    selected = {(r.item_id,r.body):r for r in
                Recommendation.objects.filter(decision_id=row.decision_id,pk__in=prior)}
    keys = [(note["item_id"],note["body"]) for note in notes]
    # Django 5.2 treats a database-default UUID as already assigned on bulk insert.
    # Allocate these keys here because the same transaction serializes them into the editor.
    created = Recommendation.objects.bulk_create([
        Recommendation(id=uuid4(),decision_id=row.decision_id,engagement_id=row.engagement_id,
                       author=actor,snapshot_id=snapshot_id,**note)
        for key,note in zip(keys,notes,strict=True) if key not in selected])
    selected.update({(r.item_id,r.body):r for r in created})
    work = dict(text=data["working_text"],recommendations=[str(selected[key].pk) for key in keys])
    sources = (row.working_text or {}).get("sources",{})
    work["sources"] = {key:sources[key] for key in work["recommendations"] if key in sources}
    return bump(row,editor=actor,working_text=work,updated_at=now())


def write(request,live,action,pk):
    case,period = context(request,live,action,pk)
    assignment = found(Assignment.objects.all(),pk=period,account=request.actor,engagement=case)
    key = identifier(request,"Idempotency-Key")
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    editing = action=="editReport"
    data = edit_input(request) if editing else payload(request,action,PublicationInput)

    def apply():
        row = found(Report.objects.select_for_update(),pk=pk,engagement=case)
        require_version(row,version)
        require(not ReportVersion.objects.filter(report=row,replaced_at=None).exists())
        require(not Job.objects.filter(owner_type=OWNER,owner_ref=pk,state="queued").exists())
        if editing:
            return save(request.actor,row,data)
        check = preview(row,content(row))
        require(not check["issues"] and all(check[k]==v for k,v in data.items()))
        record = RequestRecord.objects.get(actor=request.actor,period_key=period,action=action,request_key=key)
        job = Job.objects.create(owner_type=OWNER,owner_ref=pk,engagement_id=case.pk,queue="reports",
                                 effect_key=uuid4(),request_id=record.pk)
        event(job,"queued","report_requested",preview_digest=check["preview_digest"])
        return job

    result = recorded_write(request,assignment,action,key,version,data,Report if editing else Job,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    return response_editor(result) if editing else dict(job_id=result.pk,state="queued")
