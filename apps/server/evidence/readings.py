"""Independent interpretations of saved receipts, including atomic human selection."""
from datetime import datetime, timezone
from hmac import compare_digest
import json
from uuid import UUID

from django.apps import apps
from rest_framework import serializers as s

from findings.projection_v1 import materialize
from findings.results_v1 import project
from findings.anchors_v1 import align
from findings import mapped_results
from findings.import_outcome import reconcile
from .mapped import MEDIA

from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require, visible
from access.models import Assignment, DecisionContext, RequestRecord
from access.services import Denied, digest, recorded_write, require_version
from workflow.jobs import now
from workflow.models import Job
from . import custody
from .contracts import inputs, validate
from .models import ApplicationDecision, Observation, ProfileVersion, Reading, ReadingContext, Receipt, WorkingCopy
from .reader import TYPES

PAGES = {"readings", "observations"}
WRITES = {"reinterpret", "applyReading"}


class ReadInput(s.Serializer):
    profile_version_id = s.UUIDField()
    context_id = s.UUIDField(required=False)
    reason = s.CharField(max_length=4000)


class Apply(s.Serializer):
    comparison_id = s.UUIDField()
    accept_partial = s.BooleanField()
    reason = s.CharField(max_length=4000, required=False)


def eligible(profile, receipt):
    """Only currently published and trusted contracts may process a new import."""
    require(profile.state == "published" and profile.profile.active)
    require(TYPES.get(profile.profile.source) == receipt.media_type, "profile_version_id")
    validate(profile.profile.source, inputs(profile))
    require(receipt.size_bytes <= profile.schema_spec["max_bytes"], "profile_version_id")


def scope(request, live, action, pk, period_id=None):
    """Resolve through the visible engagement before returning a record or even a count."""
    lookup = ("receipt__pk" if action in ("readings","reinterpret") else
              "observation__pk" if action == "observation" else "reading__pk")
    case = found(visible(request.actor), **{lookup:pk})
    if action in WRITES or "X-Period-ID" in request.headers:
        if (period_id or identifier(request, "X-Period-ID")) != getattr(case, "period", live.pk):
            raise Denied("forbidden")
    return case


def outcome(row):
    # Historical readings lack this summary. Do not invent counts for them.
    value = (row.counts or {}).get("outcome")
    return {"outcome":value} if value else {}


def reading_view(row):
    issues = [dict(path=i.locator["path"], code=i.code, message=i.detail)
              for i in row.readingissue_set.all()]
    return dict(id=row.pk, context_id=row.context_id, context_version=row.context.version,
                receipt_id=row.receipt_id, job_id=row.job_id, input_id=row.input_id,
                profile_version_id=row.profile_version_id, state=row.state,
                applied=row.context.current_reading_id == row.pk, count=(row.counts or {}).get("observations"),
                issues=issues, **outcome(row), attempt_id=row.job.attempt_id, reader_release=row.reader_release,
                started_at=row.started_at, ended_at=row.ended_at)


def observation_view(row):
    def pairs(values):
        return [dict(key=k,value=v) for k,v in sorted(values.items())]
    return dict(id=row.pk, ordinal=row.ordinal, kind=row.kind, locator=row.locator["path"],
                normalized=pairs(row.normalized), field_sources=pairs(row.locator["fields"]),
                observed_at=row.observed_at)


def listing(request, live, action, pk):
    scope(request, live, action, pk)
    if action == "readings":
        return Reading.objects.filter(receipt_id=pk).select_related("job","context").prefetch_related(
            "readingissue_set"), reading_view
    return Observation.objects.filter(reading_id=pk), observation_view


def enqueue(row, body, record):
    profile = found(ProfileVersion.objects.select_related("profile"), pk=body["profile_version_id"])
    eligible(profile, row)
    require(WorkingCopy.objects.filter(receipt=row, state="ready").exists())
    if "context_id" in body:
        context = found(ReadingContext.objects, pk=body["context_id"], receipt=row, input_id=None)
    else:
        context = ReadingContext.objects.create(receipt=row, engagement_id=row.engagement_id,
                                                import_ref=record.pk)
    job = custody.start(row, "evidence.read", record)
    Reading.objects.create(context=context, receipt=row, batch_id=row.batch_id, job=job,
        engagement_id=row.engagement_id, independent_reason=body["reason"], started_at=now(),
        profile_version=profile, reader_release=profile.reader_release, source=profile.profile.source)
    custody.event(job, "queued", "reading_requested")
    return job


def differences(previous, candidate):
    """Align by file position and field, never by row number in a filtered result."""
    def fields(reading):
        if not reading:
            return {}
        # Avoid hydrating raw evidence or retaining a second copy of every row.
        rows = Observation.objects.filter(reading=reading).values_list("locator", "normalized")
        return {(locator["path"], key): value for locator, values in rows.iterator(chunk_size=500)
                for key, value in values.items()}
    old, new = fields(previous), fields(candidate)
    return [dict(locator=loc, field=key, before=old.get((loc,key)), after=new.get((loc,key)))
            for loc,key in sorted(old.keys() | new.keys()) if old.get((loc,key)) != new.get((loc,key))]


def comparison(request, live, row, context, token=None):
    """Bind a short-lived comparison to identity, assignment, versions and exact content."""
    require(row.state in ("partial","complete") and context.current_reading_id != row.pk)
    changes = differences(context.current_reading, row)
    current = int(now().timestamp())
    expiry = int.from_bytes(token.bytes[:4], "big") if token else current+600
    intent = [expiry, request.actor.pk, request.session.session_key, live.pk, context.pk, context.version, context.current_reading_id,
              row.pk, row.receipt.sha256, row.profile_version.version, row.profile_version.profile.version, changes]
    signature = bytes.fromhex(digest("comparison", json.dumps(intent, sort_keys=True, default=str)))[:12]
    key = UUID(bytes=expiry.to_bytes(4, "big")+signature)
    if token and (expiry <= current or not compare_digest(key.bytes, token.bytes)):
        raise Denied("version_conflict", 409, version=context.version)
    return dict(comparison_id=key, context_id=context.pk, context_version=context.version,
                differences=changes, **outcome(row), expires_at=datetime.fromtimestamp(expiry, timezone.utc))


def select(request, live, row, authority, body, version):
    # Serialize the pointer and its append-only decision. Deferred triggers verify both directions.
    context = ReadingContext.objects.select_for_update().get(pk=row.context_id)
    require_version(context, version)
    require(row.profile_version.state != "revoked" and row.profile_version.profile.active)
    partial = row.state == "partial"
    require(body["accept_partial"] == partial, "accept_partial")
    require(not partial or bool(body.get("reason")), "reason")
    comparison(request, live, row, context, body["comparison_id"])
    decision = ApplicationDecision.objects.create(context=context, revision=context.version+1,
        previous_id=context.current_reading_id, selected=row, engagement_id=row.engagement_id,
        authority=authority, decided_at=now(), reason=body.get("reason","Complete reading approved"))
    if row.source in MEDIA:
        mapped_results.project(row,authority.client_id)
    else:
        materialize(apps, row, authority.client_id)
        project(apps, row, authority.client_id)
        align(apps, row.engagement_id, row.pk)
        reconcile(row)
    bump(context, current_reading=row)
    return decision


def detail(request, live, action, pk, *, step_key=None, profile_id=None):
    case = scope(request, live, action, pk, live.pk if step_key else None)
    if action == "observation":
        request.target = Observation.objects.get(pk=pk)
        return observation_view(request.target)
    if hasattr(case, "period"):
        live = Assignment.objects.get(pk=case.period)
    if action != "reinterpret":
        row = Reading.objects.select_related("receipt","context","profile_version__profile").get(pk=pk)
        if action == "compareReading":
            request.target = row
            return comparison(request, live, row, row.context)
    reading = action == "reinterpret"
    key = step_key or identifier(request, "Idempotency-Key")
    version = None if reading else number(request.headers.get("X-Expected-Version",""),9007199254740991)
    body = (dict(profile_version_id=profile_id, reason="Review local import")
            if step_key else payload(request, action, ReadInput if reading else Apply))

    def decide():
        authority = DecisionContext.objects.create(client_id=case.client_id, engagement=case,
            assignment=live, scope_version_id=case.scope_version_id, actor=request.actor,
            actor_role=request.actor.role, authorization_id=case.scope_version.authorization_id,
            action=action, decided_at=now())
        request.decision_context_id = authority.pk
        if reading:
            record = RequestRecord.objects.get(actor=request.actor, action=action, period_key=live.pk, request_key=key)
            return enqueue(Receipt.objects.get(pk=pk), body, record)
        return select(request, live, row, authority, body, version)

    result = recorded_write(request, live, action, key, version, body,
                            Job if reading else ApplicationDecision, decide)
    if isinstance(result, Denied):
        return result
    request.target = result
    if reading:
        return dict(job_id=result.pk, state="queued")
    fields = differences(result.previous, result.selected)
    return dict(context_id=result.context_id, version=result.revision, selected_id=result.selected_id,
                changed_fields=sorted({item["field"] for item in fields}))
