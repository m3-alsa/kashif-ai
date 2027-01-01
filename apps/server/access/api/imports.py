"""Batch-bound local imports. A bearer never authenticates a browser request."""
from datetime import timedelta
import re
import secrets
from uuid import UUID

from django.conf import settings
from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers as s

from access.mandates import found, require, visible
from access.models import Assignment, RequestRecord
from access.services import Denied, digest, lock_directory, recorded_write
from evidence import files, readings
from evidence.models import Batch, ImportGrant, ProfileVersion, Reading, Receipt, WorkingCopy
from evidence.reader import TYPES
from .inputs import identifier, payload

MANAGE = {"importGrants", "issueImportGrant", "revokeImportGrant"}
CLIENT = {"importScope", "submitImport", "advanceImport", "importStatus"}
SOURCES = {"nmap-xml": "nmap", "nuclei-jsonl": "nuclei"}


class Issue(s.Serializer):
    period_id = s.UUIDField()
    format = s.ChoiceField(choices=SOURCES)
    minutes = s.IntegerField()


def analysts(batch):
    now = timezone.now()
    return Assignment.objects.select_related("account").filter(
        engagement_id=batch.engagement_id, role="analyst", starts_at__lte=now,
        account__is_active=True, account__must_change_password=False, account__role="analyst",
    ).filter(Q(ends_at=None) | Q(ends_at__gt=now))


def current(period, batch):
    return visible(period.account).filter(pk=batch.engagement_id, period=period.pk).first()


def manage(request, live, action, pk):
    """Issuance replay identifies the grant but cannot recover its secret."""
    if action == "importGrants":
        batch = found(Batch.objects, pk=pk)
        rows = ImportGrant.objects.filter(batch=batch).select_related("assignment__account").order_by("-created_at")
        return dict(external=batch.origin == "external",
            analysts=[dict(period_id=a.pk, display_name=a.account.display_name)
                      for a in analysts(batch) if current(a, batch)],
            grants=[dict(id=g.pk, period_id=g.assignment_id, display_name=g.assignment.account.display_name,
                         format=g.format, expires_at=g.expires_at, revoked_at=g.revoked_at,
                         last_used_at=g.last_used_at) for g in rows])

    issue = action == "issueImportGrant"
    body = payload(request, action, Issue if issue else None)
    key = identifier(request, "Idempotency-Key")
    secret = None

    def apply():
        nonlocal secret
        if not issue:
            grant = found(ImportGrant.objects, pk=pk)
            if grant.revoked_at is None:
                grant.revoked_at = timezone.now()
                grant.save(update_fields=["revoked_at"])
            return grant
        batch = found(Batch.objects, pk=pk, origin="external")
        assignment = found(analysts(batch), pk=body["period_id"])
        case = current(assignment, batch)
        require(case is not None)
        require(body["minutes"] in (15, 30, 60), "minutes")
        expires = min(timezone.now()+timedelta(minutes=body["minutes"]), case.ends_at,
                      case.scope_version.authorization.ends_at, assignment.ends_at or case.ends_at)
        secret = secrets.token_urlsafe(32)
        return ImportGrant.objects.create(batch=batch, assignment=assignment, scope_version=case.scope_version,
            format=body["format"], issuer=request.actor, expires_at=expires, token_digest=digest("import", secret))

    grant = recorded_write(request, live, action, key, None, body, ImportGrant, apply)
    if isinstance(grant, Denied):
        return grant
    request.target = grant
    return dict(id=grant.pk, token=secret) if issue else dict(id=grant.pk)


def authorize(request):
    # Same exclusion as handoff, role changes and revocation. Validate again on
    # polling and replay, even when the operation already reached a terminal state.
    auth = re.fullmatch(r"Bearer ([A-Za-z0-9_-]{43})", request.headers.get("Authorization", ""))
    if settings.SESSION_COOKIE_NAME in request.COOKIES or not auth:
        raise Denied("forbidden")
    lock_directory()
    now = timezone.now()
    grant = ImportGrant.objects.select_related("assignment__account", "batch").filter(
        token_digest=digest("import", auth[1]), revoked_at=None, expires_at__gt=now,
        batch__origin="external", assignment__role="analyst", assignment__account__is_active=True,
        assignment__account__role="analyst", assignment__account__must_change_password=False).first()
    case = current(grant.assignment, grant.batch) if grant else None
    if not case or case.scope_version_id != grant.scope_version_id:
        raise Denied("forbidden")
    request.actor = grant.assignment.account
    request.target = grant
    grant.last_used_at = now
    grant.save(update_fields=["last_used_at"])
    return grant


def published(source, receipt):
    candidates = ProfileVersion.objects.select_related("profile").filter(
        profile__source=source, profile__active=True, state="published")
    match = None
    for profile in candidates:
        try:
            readings.eligible(profile, receipt)
        except Denied:
            continue
        if match:
            raise Denied("reader_ambiguous", 409)
        match = profile.pk
    if not match:
        raise Denied("reader_unavailable", 409)
    return match


def client(request, action, pk):
    grant = authorize(request)
    batch, period = grant.batch, grant.assignment
    if action == "importScope":
        return dict(grant_id=grant.pk, batch_id=batch.pk, format=grant.format, version=batch.version)

    # The existing request ledger is also the operation journal. Keys cannot be
    # selected by a browser user or recovered by a second grant for the same actor.
    def key(step):
        return UUID(hex=digest("import-step", f"{grant.pk}/{pk}/{step}")[:32])

    def result(step):
        row = RequestRecord.objects.filter(actor=request.actor, period_key=period.pk,
                                           action=step, request_key=key(step)).first()
        if row and row.state != "committed":
            raise Denied("pending" if row.state == "pending" else "invalid_transition", 409)
        return row.result_ref if row else None

    source = SOURCES[grant.format]
    if action == "submitImport":
        if (identifier(request, "X-Batch-ID") != batch.pk or
                request.headers.get("X-Import-Format") != grant.format):
            raise Denied("forbidden")
        policy = request.headers.get("X-Duplicate-Policy")
        require(policy in ("new", "reuse", "ask"), "duplicate")
        uploaded = files.write(request, period, "uploadReceipt", batch.pk,
                               step_key=key("uploadReceipt"), media=TYPES[source], duplicate=policy)
        if isinstance(uploaded, Denied):
            return uploaded
    advance = action == "advanceImport"
    if advance:
        payload(request, action)
    receipt = found(Receipt.objects, pk=result("uploadReceipt"), batch=batch, media_type=TYPES[source])

    def status(state, reason=None, reading=None):
        return dict(schema_version=1, operation_id=pk, receipt_id=receipt.pk,
                    reading_id=reading.pk if reading else None, state=state,
                    outcome=readings.outcome(reading).get("outcome") if reading else None,
                    reason_code=reason)

    job = result("reinterpret")
    if job:
        row = found(Reading.objects, job_id=job, receipt=receipt)
        reason = row.readingissue_set.order_by("id").values_list("code", flat=True).first()
        return status("reading" if row.state == "running" else row.state, reason, row)
    job = result("prepareCopy")
    if not job:
        if not advance:
            return status("uploaded")
        copy = files.write(request, period, "prepareCopy", receipt.pk, step_key=key("prepareCopy"))
        return copy if isinstance(copy, Denied) else status("copying")
    copy = found(WorkingCopy.objects, job_id=job, receipt=receipt)
    if copy.state == "preparing":
        return status("copying")
    if copy.state != "ready":
        return status("failed", copy.failure_code or "copy_unavailable")
    if not advance:
        return status("uploaded")
    queued = readings.detail(request, period, "reinterpret", receipt.pk,
                             step_key=key("reinterpret"), profile_id=published(source, receipt))
    if isinstance(queued, Denied):
        return queued
    return status("reading", reading=Reading.objects.get(job_id=queued["job_id"]))
