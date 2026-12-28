"""Create a stable print copy only from an authorized issued Word artifact."""
from hashlib import sha256
import re
from uuid import UUID

from django.db import transaction
from django.http import HttpResponse
from django.utils.http import content_disposition_header
from django.utils.timezone import now
from rest_framework import serializers

from access.api.inputs import identifier, payload
from access.mandates import found
from access.models import Assignment
from access.services import Denied, authorize, recorded_write, record_authority
from evidence.custody import vault

from .models import ReportPdf, ReportVersion
from .pdf_render import RenderFailure, render_pdf
from .reports import authorized, context


class PdfRequest(serializers.Serializer):
    version_id = serializers.UUIDField()
    sha256 = serializers.RegexField(r"\A[0-9a-f]{64}\Z",trim_whitespace=False)


def current(request,live,pk,version_id):
    case,period = context(request,live,"reportFile",pk)
    edition = found(ReportVersion.objects.select_related("report").defer("body"),
                    pk=version_id,report_id=pk,engagement=case,replaced_at=None)
    if not authorized(case):
        raise Denied("forbidden")
    return case,period,edition


def word(edition,expected):
    if edition.sha256!=expected:
        raise Denied("version_conflict",409)
    status,_,data = vault().inspect("report",edition.storage_key,expected)
    if status!="verified":
        raise Denied("file_unavailable",409)
    return data


def prepare(request,pk):
    """Keep the browser invocation outside all database and directory locks."""
    with transaction.atomic():
        _,live = authorize(request,"prepareReportPdf",None)
        identifier(request,"Idempotency-Key")
        info = payload(request,"prepareReportPdf",PdfRequest)
        _,_,edition = current(request,live,pk,info["version_id"])
        if ReportPdf.objects.filter(edition=edition).exists():
            return
        data = word(edition,info["sha256"])
    try:
        request.print_copy = render_pdf(data)
    except RenderFailure:
        raise Denied("unavailable",503) from None


def checked_bytes(row,expected):
    if row.sha256!=expected:
        raise Denied("version_conflict",409)
    data = bytes(row.content or b"")
    if not data.startswith(b"%PDF-") or sha256(data).hexdigest()!=expected:
        raise Denied("file_unavailable",409)
    return data


def audit(request,live,action,pk,row):
    case,period,_ = current(request,live,pk,row.edition_id)
    record_authority(request,action,case,case.scope_version.authorization_id,now(),
                     assignment_id=period if request.actor.role=="reviewer" else None)
    request.audit_reason = row.sha256
    request.target = row


def issue(request,live,pk):
    info = payload(request,"prepareReportPdf",PdfRequest)
    key = identifier(request,"Idempotency-Key")
    _,period,edition = current(request,live,pk,info["version_id"])
    word(edition,info["sha256"])
    actor = request.actor
    scope = found(Assignment.objects.all(),pk=period,account=actor,engagement_id=edition.engagement_id) if actor.role=="reviewer" else live

    def publish():
        row = ReportPdf.objects.filter(edition=edition).first()
        if not row:
            data = getattr(request,"print_copy",None)
            if not data or len(data)>16777216 or not data.startswith(b"%PDF-"):
                raise Denied("file_unavailable",409)
            row = ReportPdf.objects.create(edition=edition,content=data,sha256=sha256(data).hexdigest())
        audit(request,live,"prepareReportPdf",pk,row)
        return row

    row = recorded_write(request,scope,"prepareReportPdf",key,edition.revision,info,ReportPdf,publish)
    if isinstance(row,Denied):
        return row
    data = checked_bytes(row,row.sha256)
    return dict(sha256=row.sha256,word_sha256=edition.sha256,bytes=len(data))


def download(request,live,pk):
    digest = request.GET.get("sha256","")
    if not re.fullmatch("[0-9a-f]{64}",digest):
        raise Denied("invalid",400)
    try:
        version_id = UUID(request.GET.get("version_id",""))
    except ValueError:
        raise Denied("invalid",400) from None
    _,_,edition = current(request,live,pk,version_id)
    row = found(ReportPdf.objects.all(),edition=edition)
    data = checked_bytes(row,digest)
    audit(request,live,"reportPdf",pk,row)
    response = HttpResponse(data,content_type="application/pdf")
    name = f"{edition.report.reference}-r{edition.revision}.pdf"
    response["Content-Disposition"] = content_disposition_header(True,name)
    response["Cache-Control"] = "private, no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response
