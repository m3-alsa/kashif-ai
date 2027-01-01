"""API02 evidence boundary. Reauthorize before replay, listing and binary delivery."""
from hashlib import sha256
from uuid import uuid4

from django.db.models import Max, OuterRef, Subquery
from django.http import HttpResponse
from django.utils.http import content_disposition_header
from rest_framework import serializers as s

from access.api.engagements import Labels, UtcTime
from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require, visible
from access.models import Assignment, DecisionContext, Engagement, RequestRecord
from access.services import Denied, recorded_write, require_version
from workflow.jobs import now
from workflow.models import Job
from . import capacity, custody
from .models import Batch, IntegrityCheck, Receipt, WorkingCopy
from .vault import CapacityError, InvalidLine, classify, LIMIT

PAGES = {"batches", "receipts", "integrity"}
WRITES = {"createBatch", "uploadReceipt", "prepareCopy"}


class BatchInput(s.Serializer):
    reference = s.CharField(max_length=64)
    source = s.CharField(max_length=80)
    observed_at = UtcTime(required=False)
    observed_until = UtcTime(required=False)
    observed_zone = s.CharField(max_length=64, required=False)
    precision_kind = s.ChoiceField(choices=["second", "minute", "hour", "day", "unknown"])
    missing_reason = s.CharField(max_length=4000, required=False)
    coverage = Labels(allow_empty=False)
    completeness = s.ChoiceField(choices=["unknown", "complete", "partial"])

    def validate(self, data):
        if data["precision_kind"] == "unknown":
            require("missing_reason" in data and not {"observed_at", "observed_zone", "observed_until"} & data.keys(),
                    "missing_reason")
        else:
            require("missing_reason" not in data and {"observed_at", "observed_zone"} <= data.keys(), "observed_at")
            require("observed_until" not in data or data["observed_until"] >= data["observed_at"], "observed_until")
        return data


class Reason(s.Serializer):
    reason = s.CharField(max_length=4000)


def batch_view(row):
    return dict(id=row.pk, reference=row.reference_code, source=row.source, observed_at=row.observed_at,
                missing_reason=row.missing_reason, completeness=row.completeness, version=row.version)


def receipt_view(row):
    return dict(id=row.pk, batch_id=row.batch_id, original_name=row.original_name, number=row.number,
                sha256=row.sha256, received_at=row.received_at, media_type=row.media_type,
                size_bytes=row.size_bytes, ordinal=row.ordinal)


def context(request, live, action, pk, period_id=None):
    """Scope the parent first, even for an empty child collection."""
    lookup = "pk" if action in ("createBatch", "batches") else (
        "batch__pk" if action in ("uploadReceipt", "receipts") else "receipt__pk")
    case = found(visible(request.actor), **{lookup: pk})
    if action in WRITES or action == "receiptFile" or "X-Period-ID" in request.headers:
        if (period_id or identifier(request, "X-Period-ID")) != getattr(case, "period", live.pk):
            raise Denied("forbidden")
    return case


def listing(request, live, action, pk):
    context(request, live, action, pk)
    if action == "batches":
        return Batch.objects.filter(engagement_id=pk), batch_view
    if action == "receipts":
        return Receipt.objects.filter(batch_id=pk), receipt_view
    checks = IntegrityCheck.objects.filter(receipt_id=pk)
    latest = checks.filter(object_ref=OuterRef("object_ref")).order_by("-checked_at", "-id")
    copies = WorkingCopy.objects.filter(receipt_id=pk, pk=OuterRef("object_ref"))
    rows = checks.filter(pk=Subquery(latest.values("id")[:1])).annotate(
        ordinal=Subquery(copies.values("ordinal")[:1]))
    return rows, lambda r: dict(copy_kind=r.copy_kind, ordinal=r.ordinal, checked_at=r.checked_at,
                                outcome=r.outcome, reason=r.reason)


def read(request, live, action, pk):
    context(request, live, action, pk)
    row = request.target = Receipt.objects.get(pk=pk)
    if action == "receipt":
        return receipt_view(row)
    data = custody.check_original(row, "evidence.download")
    if data is None:
        return Denied("file_unavailable", 409)
    context(request, live, action, pk)
    response = HttpResponse(data, content_type="application/octet-stream")
    response["Content-Disposition"] = content_disposition_header(True, row.original_name)
    response["Cache-Control"] = "private, no-store"
    return response


def upload(request):
    if request.content_type != "multipart/form-data":
        raise Denied("unsupported_format", 415)
    require(not request.POST and set(request.FILES) == {"file"} and len(request.FILES.getlist("file")) == 1, "file")
    file = request.FILES["file"]
    if file.size > LIMIT:
        raise Denied("too_large", 413)
    data = file.read(LIMIT + 1)
    try:
        media = classify(file.name, data)
    except InvalidLine as error:
        raise Denied("unsupported_format", 415, field=f"file/lines/{error.line}", issue="invalid_jsonl") from None
    except ValueError:
        raise Denied("unsupported_format", 415) from None
    return dict(original_name=file.name, size_bytes=len(data), media_type=media, sha256=sha256(data).hexdigest()), data


def write(request, live, action, pk, *, step_key=None, media=None, duplicate=None):
    actor = request.actor
    # Only a server-authorized import step can supply the assignment and key.
    period_id = live.pk if step_key else None
    case = context(request, live, action, pk, period_id)
    period = Assignment.objects.get(pk=case.period)
    key = step_key or identifier(request, "Idempotency-Key")
    version = None
    if action == "uploadReceipt":
        version = number(request.headers.get("X-Expected-Version", ""), 9007199254740991)
        body, data = upload(request)
        if media and body["media_type"] != media:
            raise Denied("unsupported_format", 415)
    elif step_key:
        body = {"reason": "Verify local import"}
    else:
        body = payload(request, action, BatchInput if action == "createBatch" else Reason)

    def apply():
        # Assignment changes share the directory lock. Serialize numbering per engagement.
        Engagement.objects.select_for_update().get(pk=case.pk)
        context(request, live, action, pk, period_id)
        record = RequestRecord.objects.get(actor=actor, action=action, period_key=period.pk, request_key=key)
        request.decision_context_id = DecisionContext.objects.create(client_id=case.client_id, engagement=case,
            assignment=period, scope_version_id=case.scope_version_id, actor=actor, actor_role=actor.role,
            authorization_id=case.scope_version.authorization_id, action=action, decided_at=now()).pk
        if action == "createBatch":
            reference = body.pop("reference")
            require(not Batch.objects.filter(engagement=case, reference_code=reference).exists(), "reference")
            return Batch.objects.create(client_id=case.client_id, engagement=case, submitted_by=actor,
                origin="external", reference_code=reference, coverage={"items": body.pop("coverage")}, **body)
        if action == "prepareCopy":
            try:
                return custody.enqueue(Receipt.objects.get(pk=pk), record)
            except CapacityError:
                raise Denied("storage_limit", 409) from None
        batch = Batch.objects.select_for_update().get(pk=pk)
        require_version(batch, version)
        require(batch.origin == "external")
        if duplicate in ("ask", "reuse"):
            # Serialize the decision with browser deposits. A retry of an already
            # committed intent bypasses this check through recorded_write.
            prior = Receipt.objects.filter(batch=batch, sha256=body["sha256"],
                media_type=body["media_type"]).order_by("-number").first()
            if prior and duplicate == "ask":
                raise Denied("duplicate_receipt", 409)
            if duplicate == "reuse":
                require(prior is not None)
                return prior
        last = Receipt.objects.filter(engagement=case).aggregate(n=Max("number"))["n"] or 0
        storage = uuid4()
        try:
            reservation = capacity.reserve(actor.pk, case.pk, "original", storage, len(data))
            custody.vault().put("original", storage, data)
            capacity.stored(reservation)
        except CapacityError:
            raise Denied("storage_limit", 409) from None
        row = Receipt.objects.create(batch=batch, engagement=case, request=record, submitted_by=actor,
            number=last + 1, storage_key=storage, received_at=now(), **body)
        if custody.check_original(row, "evidence.deposit", record) is None:
            raise Denied("file_unavailable", 409)
        bump(batch)
        return row

    model = {"createBatch": Batch, "uploadReceipt": Receipt, "prepareCopy": Job}[action]
    intent = dict(body, duplicate=duplicate) if duplicate else body
    result = recorded_write(request, period, action, key, version, intent, model, apply)
    if isinstance(result, Denied) and result.code == "duplicate_receipt":
        # A warning precedes a decision. Release the unused key with this transaction.
        raise result
    if isinstance(result, Denied):
        return result
    request.target = result
    if action == "prepareCopy":
        return dict(job_id=result.pk, state="queued")
    return batch_view(result) if action == "createBatch" else receipt_view(result)
