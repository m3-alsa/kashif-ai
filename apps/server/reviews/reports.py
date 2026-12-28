"""Access checks and revision boundaries for the manual report editor."""
from copy import deepcopy
from uuid import UUID, uuid4

from django.db.models import OuterRef, Subquery
from django.http import HttpResponse
from django.utils.http import content_disposition_header
from django.utils.timezone import now
from rest_framework import serializers

from access.api.inputs import identifier, json_body, number, payload
from access.mandates import bump, found, require, valid_at, visible, readable
from access.models import Assignment, RequestRecord
from access.services import Denied, record_authority, recorded_write, require_version
from evidence.custody import event, vault
from workflow.models import Job

from .models import Recommendation, Report, ReportVersion, ReportCorrection, SnapshotItem
from .report_data import content, editor, frozen_context, preview
from .document import legacy, validate
from .word import AR_RELEASE, RELEASE

MANAGER = {"requestCorrection","cancelCorrection"}
WRITES = {"editReport","issueReport","applyCorrection","saveReportTemplate","reviewReport"}
READS = {"editor","reportPreview","reportFile","reportTemplates"}
PAGES = {"reports","editions","corrections","reportNotes"}
OWNER = "report.word"
MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


class ActionInput(serializers.Serializer):
    item_id = serializers.UUIDField()
    body = serializers.CharField(max_length=4000)
    provenance = serializers.ChoiceField(choices=["manual"])


class EditInput(serializers.Serializer):
    correction_id = serializers.UUIDField(required=False)
    working_text = serializers.CharField(max_length=50000)
    recommendations = ActionInput(many=True,max_length=500)


class PublicationInput(serializers.Serializer):
    template_release = serializers.CharField(max_length=64)
    preview_digest = serializers.RegexField(r"^[0-9a-f]{64}$")


class CancelInput(serializers.Serializer):
    reason = serializers.CharField(max_length=4000)


class RequestInput(CancelInput):
    previous_id = serializers.UUIDField()


class ReplaceInput(PublicationInput):
    previous_id = serializers.UUIDField()
    report_version = serializers.IntegerField(min_value=1)


def context(request,live,action,pk):
    cases = visible(request.actor) if action=="issueReport" else readable(request.actor)
    case = found(cases,**({"pk":pk} if action=="reports" else {"report__id":pk}))
    period = getattr(case,"period",live.pk)
    if identifier(request,"X-Period-ID")!=period:
        raise Denied("forbidden")
    if action in {"editor","editReport","reportPreview"} and case.status=="closed":
        if not ReportCorrection.objects.filter(report_id=pk,state="pending").exists():
            raise Denied("not_found",404)
    request.target = case
    return case,period


def listing(request,live,action,pk):
    case,period = context(request,live,action,pk)
    if action=="reports":
        current = ReportVersion.objects.filter(report_id=OuterRef("pk"),replaced_at=None)
        pending = ReportCorrection.objects.filter(report_id=OuterRef("pk"),state="pending")
        rows = Report.objects.filter(engagement=case).select_related("decision").annotate(
            current_id=Subquery(current.values("id")[:1]),
            correction_id=Subquery(pending.values("id")[:1]))
        return rows,report_view,str(period)
    if action=="corrections":
        return ReportCorrection.objects.filter(report_id=pk),correction_view,str(period)
    if action=="reportNotes":
        from .report_notes import history,project
        return history(case,pk),project,str(period)
    rows = ReportVersion.objects.filter(report_id=pk,engagement=case)
    if request.actor.role=="reviewer":
        return rows.select_related("reportchange"),review_edition,str(period)
    return rows,edition_view,str(period)


def report_view(row):
    return dict(id=row.pk,reference=row.reference,version=row.version,decision_id=row.decision_id,
                current_id=row.current_id,correction_id=row.correction_id,snapshot_id=row.decision.snapshot_id)


def correction_view(row):
    return dict(id=row.pk,previous_id=row.previous_id,replacement_id=row.replacement_id,
                reason=row.reason,cancellation_reason=row.cancellation_reason,state=row.state,version=row.version)


def edition_view(row):
    return dict(id=row.pk,revision=row.revision,sha256=row.sha256,
                issued_at=row.issued_at,replaced_at=row.replaced_at)


def review_edition(row):
    data = dict(edition_view(row),template_release=row.template_release)
    if hasattr(row,"reportchange"):
        data.update(changes=row.reportchange.changes)
    return data


def authorized(case):
    """Manager visibility includes history, but file access needs an unexpired mandate."""
    instant = now()
    if case.status=="closed":
        return case.client.active and case.scope_version.authorization.revoked_at is None
    return (case.client.active and case.status=="active" and case.starts_at<=instant<case.ends_at and
            valid_at(case.scope_version.authorization,instant))


def read(request,live,action,pk):
    if action=="reportTemplates":
        from .templates import catalog
        return catalog(request,live,pk)
    case,_ = context(request,live,action,pk)
    row = request.target = found(Report.objects.all(),pk=pk,engagement=case)
    if action in {"editor","reportPreview"}:
        pending = ReportCorrection.objects.filter(report=row,state="pending").first()
        if pending:
            row.working_text = pending.draft
        if action=="editor":
            return response_editor(row,pending)
    if action=="reportPreview":
        # Explicit preview preference only. Issue and retry are bound to the signed-off release.
        release = AR_RELEASE if request.headers.get("Accept-Language") == "ar" else RELEASE
        return preview(row,content(row,release))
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
    checked, period = context(request,live,action,pk)
    if not authorized(checked):
        raise Denied("forbidden")
    found(ReportVersion.objects.all(),pk=edition.pk,replaced_at=None)
    record_authority(request, action, checked, checked.scope_version.authorization_id, now(),
                     assignment_id=period if request.actor.role == "reviewer" else None)
    request.target = edition
    response = HttpResponse(data,content_type=MIME)
    response["Content-Disposition"] = content_disposition_header(True,f"{row.reference}-r{edition.revision}.docx")
    response["Cache-Control"] = "private, no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response


def response_editor(row,pending=None):
    from .assistance import status
    result = dict(editor(row),assistant=status(),**frozen_context(row.decision.snapshot),
                  document=(row.working_text or {}).get("document") or legacy(row.decision.snapshot_id))
    if pending:
        result.update(correction_id=pending.pk,correction_version=pending.version)
    return result


def edit_input(request):
    raw = json_body(request)
    has_doc = "document" in raw
    doc = raw.pop("document",None)
    require(set(raw)-{"correction_id"}=={"working_text","recommendations"} and type(raw["recommendations"]) is list,"recommendations")
    require(len(raw["recommendations"])<=500,"recommendations")
    for entry in raw["recommendations"]:
        require(isinstance(entry,dict) and set(entry)=={"item_id","body","provenance"}
                and all(type(v) is str for v in entry.values()),"recommendations")
    for text in [raw["working_text"],*(entry["body"] for entry in raw["recommendations"])]:
        require(isinstance(text,str) and all(c in "\n\t\r" or
                (ord(c)>=32 and not 0xd800<=ord(c)<=0xdfff and c not in "\uffff\ufffe") for c in text),"working_text")
    form = EditInput(data=raw)
    require(form.is_valid(),"recommendations")
    data = form.validated_data
    if has_doc:
        # Keep the exact source string for UTF-16 mark offsets. The serializer still rejects blank text.
        require(len(raw["working_text"])<=50000,"working_text")
        data.update(document=doc,working_text=raw["working_text"])
    return data


def save(actor,row,data,pending=None):
    """Write a revision of the selection. Never repoint an old recommendation."""
    notes = data["recommendations"]
    ids = {n["item_id"] for n in notes}
    snapshot_id = row.decision.snapshot_id
    # A legacy client must not flatten an existing structured draft on autosave.
    previous = row.working_text or {}
    doc = data.get("document",previous.get("document"))
    if "document" in data or doc is not None:
        snapshot = row.decision.snapshot
        try:
            validate(doc,snapshot_id,{str(i) for i in SnapshotItem.objects.filter(snapshot=snapshot).values_list("pk",flat=True)},
                     {f["id"] for f in snapshot.frozen["receipts"]},data["working_text"])
        except ValueError:
            raise Denied("invalid",422,field="document") from None
        style = doc.get("style",{})
        if "template_id" in style:
            from .models import ReportTemplate
            require(ReportTemplate.objects.filter(pk=style["template_id"],version=style["template_version"]).exists(),"document")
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
    if doc is not None:
        work["document"] = deepcopy(doc)
    sources = (row.working_text or {}).get("sources",{})
    work["sources"] = {key:sources[key] for key in work["recommendations"] if key in sources}
    if pending:
        bump(pending,draft=work)
        return bump(row,updated_at=now())
    return bump(row,editor=actor,working_text=work,updated_at=now())


def write(request,live,action,pk):
    """Serialize correction decisions and publication on their common report."""
    if action=="saveReportTemplate":
        from .templates import catalog
        return catalog(request,live,pk)
    if action=="reviewReport":
        from .report_notes import write_note
        return write_note(request,live,pk)
    by_request = action in ("applyCorrection","cancelCorrection")
    report_id = found(ReportCorrection.objects.all(),pk=pk).report_id if by_request else pk
    case,period = context(request,live,action,report_id)
    if not authorized(case):
        raise Denied("forbidden")
    scope = live if action in MANAGER else found(Assignment.objects.all(),pk=period,account=request.actor,engagement=case)
    key = identifier(request,"Idempotency-Key")
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    editing = action=="editReport"
    forms = {"issueReport":PublicationInput,"applyCorrection":ReplaceInput,
             "requestCorrection":RequestInput,"cancelCorrection":CancelInput}
    data = edit_input(request) if editing else payload(request,action,forms[action])

    def apply():
        row = found(Report.objects.select_for_update(),pk=report_id,engagement=case)
        pending = ReportCorrection.objects.select_for_update().filter(report=row,state="pending").first()
        current = ReportVersion.objects.filter(report=row,replaced_at=None).first()
        if by_request:
            require(pending and pending.pk==pk)
            require_version(pending,version)
        else:
            require_version(row,version)
        if action=="requestCorrection":
            require(current and current.pk==data["previous_id"] and not pending)
            bump(row,updated_at=now())
            return ReportCorrection.objects.create(report=row,previous=current,requested_by=request.actor,
                                                   reason=data["reason"],draft=deepcopy(row.working_text))
        if action=="cancelCorrection":
            bump(row,updated_at=now())
            return bump(pending,state="cancelled",cancellation_reason=data["reason"],draft=None,completed_at=now())
        require(not Job.objects.filter(owner_type=OWNER,owner_ref=report_id,state="queued").exists())
        if current:
            require(pending and pending.previous_id==current.pk)
            if editing:
                require(data.get("correction_id")==pending.pk)
            else:
                require(action=="applyCorrection" and data["previous_id"]==current.pk)
                require_version(row,data["report_version"])
                require(pending.draft!=row.working_text)
            row.working_text = pending.draft
        else:
            require(not pending and not by_request and "correction_id" not in data)
        if editing:
            return save(request.actor,row,data,pending)
        require(data["template_release"] in (RELEASE, AR_RELEASE))
        check = preview(row,content(row,data["template_release"]))
        require(not check["issues"] and all(check[k]==data[k] for k in ("template_release","preview_digest")))
        record = RequestRecord.objects.get(actor=request.actor,period_key=period,action=action,request_key=key)
        job = Job.objects.create(owner_type=OWNER,owner_ref=report_id,engagement_id=case.pk,queue="reports",
                                 effect_key=uuid4(),request_id=record.pk)
        metadata = {"correction_id":str(pending.pk)} if pending else {}
        event(job,"queued","report_requested",preview_digest=check["preview_digest"],
              template_release=check["template_release"],**metadata)
        return job

    model = ReportCorrection if action in MANAGER else Report if editing else Job
    result = recorded_write(request,scope,action,key,version,data,model,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    if action in MANAGER:
        return correction_view(result)
    if editing:
        pending = ReportCorrection.objects.filter(report=result,state="pending").first()
        if pending:
            result.working_text = pending.draft
        return response_editor(result,pending)
    return dict(job_id=result.pk,state="queued")
