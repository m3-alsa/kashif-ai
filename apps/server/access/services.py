"""Account decisions. Call HTTP operations inside the request's audit transaction."""
from datetime import timedelta
import json
from uuid import uuid4

from django.conf import settings
from django.contrib import auth
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db import connection, transaction
from django.utils import timezone
from django.utils.crypto import salted_hmac
from operations.records import access_event
from .models import Account, ActiveSession, DecisionContext, RequestRecord


class Denied(Exception):
    """Only public codes and field pointers may cross the HTTP boundary."""

    def __init__(self, code, status=403, *, field=None, version=None, issue="invalid"):
        self.code, self.status = code, status
        self.field, self.version, self.issue = field, version, issue


def digest(purpose, value):
    return salted_hmac("access." + purpose, value, algorithm="sha256").hexdigest()


def lock_directory(*, shared=False):
    """Keep access-sensitive reads compatible while serializing directory changes."""
    # Take this before any account lock. The shared mode lets ordinary reads run
    # together while preventing a handoff or revocation from committing midway.
    # The exclusive mode also protects an empty database, where SELECT FOR UPDATE
    # cannot yet lock a row.
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock_shared(31001)" if shared
                       else "SELECT pg_advisory_xact_lock(31001)")


def validate_secret(account, password):
    if not 15 <= len(password) <= 512:
        raise ValidationError("Choose a password between 15 and 512 characters.")
    validate_password(password, account)


@transaction.atomic
def bootstrap(login, name, password):
    lock_directory()
    if Account.objects.exists():
        raise ValidationError("This installation is already initialized.")
    user = Account(login=login.lower().strip(), display_name=name.strip(), role=Account.Role.MANAGER)
    validate_secret(user, password)
    user = Account.objects.create_user(login, name, user.role, password)
    access_event(uuid4(), "bootstrap", "allowed", target=user)
    return user


def sign_in(request, login, password):
    """Verify before rotating. A bad password must never touch an existing period."""
    login = login.lower().strip()
    # Every browser reaches the local service through one loopback address, so an
    # address-wide denial would let attempts against any name lock out all accounts.
    # The digest keeps login text out of cache while preserving targeted throttling.
    key = digest("limit", login)
    cache.add(key, 0, timeout=60)
    if cache.incr(key) > 10:
        raise Denied("rate_limited", 429)
    account = Account.objects.select_for_update().filter(login=login).first()
    if account is None:
        make_password(password)
        raise Denied("bad_credentials")
    request.actor = account
    if not check_password(password, account.password) or not account.is_active:
        raise Denied("bad_credentials")
    account.version += 1
    account.session_epoch += 1
    account.last_login = timezone.now()
    account.save(update_fields=["last_login", "session_epoch", "version"])
    request.session.flush()
    auth.login(request, account, backend="django.contrib.auth.backends.ModelBackend")
    request.session.set_expiry(account.last_login + timedelta(seconds=settings.SESSION_COOKIE_AGE))
    request.session.save()
    ActiveSession.objects.filter(account=account).delete()
    live = ActiveSession.objects.create(
        account=account, key_digest=digest("key", request.session.session_key),
        epoch=account.session_epoch, expires_at=request.session.get_expiry_date(),
    )
    return account, live


def authorize(request, action, period):
    """Recheck the epoch under the same lock used for logout, disable and sign-in."""
    changes_directory = action in ("issueMcpGrant", "activateMcpGrant", "revokeMcpGrant", "issueImportGrant", "revokeImportGrant", "requestCorrection","cancelCorrection","applyCorrection","submitProof","verifyProof","confirmReturn","requestRisk","reviseDue","decideRisk","revokeRisk","deliver","startCycle","assignCycle","closeEngagement","suggest","cancelSuggestion","chooseSuggestion","reportFile","issueReport","editReport","review","saveDraft","submitDraft","reinterpret", "applyReading", "compareBatch", "decideFinding", "match", "reviewService", "enrich", "createBatch", "uploadReceipt", "prepareCopy", "receiptFile",
                  "createAccount", "updateAccount", "assign", "activate", "createClient", "saveLayout", "markRead",
                  "createTask", "replaceTask", "confirmTask", "startSample", "taskAction", "operationAction",
                "cancelEngagement", "updateClient", "revoke", "toggleReader", "updateComponent", "profileTransition",
                  "createReaderProposal","editReaderProposal","reviewReaderProposal","saveFindingViews",
                  "prepareFindingExport","downloadFindingExport","saveReportTemplate","reviewReport","prepareReportPdf","reportPdf")
    if changes_directory:
        lock_directory()
    if not request.user.is_authenticated:
        raise Denied("sign_in_required")
    if not changes_directory:
        lock_directory(shared=True)
    # Workers hold a task lock before inserting a recipient FK. NO KEY UPDATE still
    # serializes account writes but permits that FK check while a monitor waits on the task.
    actor = Account.objects.select_for_update(no_key=True).get(pk=request.user.pk)
    request.actor = actor
    live = ActiveSession.objects.filter(
        account=actor, epoch=actor.session_epoch, expires_at__gt=timezone.now(),
        key_digest=digest("key", request.session.session_key),
    ).first()
    if not actor.is_active or not live:
        raise Denied("sign_in_required")
    if period is not None and period != str(live.id):
        raise Denied("forbidden")
    if action not in ("session", "changePassword", "logout"):
        shared = {"proofs","history","risks","cycles","cycle","reports","decision","submission","submissions","snapshotItems","enrichmentHistory", "revisions", "proposals", "decisions", "matches", "findings", "summary", "occurrences", "finding", "assets", "relations", "services", "assetSources", "serviceLinks", "operations", "operation", "outputs", "readings", "observation", "observations", "compareReading", "batches", "receipts", "receipt", "receiptFile", "integrity", "preferences", "saveLayout", "workspace", "notifications", "markRead",
                  "requestStatus", "dictionaries", "entries", "listEngagements", "engagement", "scope", "dashboard", "trainingResults",
                  "readers", "profiles", "profile", "task", "tasks", "attempts", "job", "events", "monitor",
                  "findingViews","saveFindingViews","prepareFindingExport","downloadFindingExport"}
        if action in ("submitProof","requestRisk","saveDraft","submitDraft","draft","preview","confirmTask", "preflight", "reinterpret", "applyReading", "compareBatch", "decideFinding", "match", "reviewService", "enrich", "createBatch", "uploadReceipt", "prepareCopy", "createTask", "replaceTask", "startSample", "taskAction", "operationAction"):
            if actor.role != Account.Role.ANALYST:
                raise Denied("forbidden")
            shared.add(action)
        if action in ("corrections","editions","reportFile","reportPdf","prepareReportPdf") and actor.role==Account.Role.REVIEWER:
            shared.add(action)
        if action in ("applyCorrection","verifyProof","confirmReturn","suggest","suggestions","cancelSuggestion","suggestionItems","chooseSuggestion","review","editor","editReport","issueReport","reportPreview","reportTemplates","saveReportTemplate","reviewReport","reportNotes"):
            if actor.role != Account.Role.REVIEWER:
                raise Denied("forbidden")
            shared.add(action)
        if action in ("createReaderProposal","editReaderProposal"):
            if actor.role!=Account.Role.ANALYST:
                raise Denied("forbidden")
            shared.add(action)
        if action=="readerProposals" and actor.role==Account.Role.ANALYST:
            shared.add(action)
        if action == "propose":
            if actor.role not in (Account.Role.ANALYST, Account.Role.REVIEWER):
                raise Denied("forbidden")
            shared.add(action)
        if actor.must_change_password or (action not in shared and actor.role != Account.Role.MANAGER):
            raise Denied("forbidden")
    return actor, live


def require_version(user, version):
    if user.version != version:
        raise Denied("version_conflict", 409, version=user.version)


def sign_out(request, account, live, change=None, version=None):
    """Revoke the active period and remove this Django session in one transaction."""
    if change:
        require_version(account, version)
        if not check_password(change["current"], account.password):
            raise Denied("bad_credentials")
        try:
            validate_secret(account, change["replacement"])
        except ValidationError:
            raise Denied("invalid", 422, field="replacement") from None
        if change["replacement"] == change["current"]:
            raise Denied("invalid", 422, field="replacement")
        account.set_password(change["replacement"])
        if settings.ENVIRONMENT == "desktop" and account.must_change_password and account.login=="24164341@su.edu.ye":
            from pathlib import Path
            transaction.on_commit(lambda: Path("/login/first-login.txt").unlink(missing_ok=True), robust=True)
        account.must_change_password = False
    account.session_epoch += 1
    account.version += 1
    account.save(update_fields=["session_epoch","version","password","must_change_password"])
    live.delete()
    auth.logout(request)


def account_write(request, live, action, key, version, body, target_id):
    return recorded_write(request, live, action, key, version, body, Account,
                          lambda: apply_change(action, body, target_id, version))


def record_authority(request, action, case, authorization_id, at, *, assignment_id=None):
    """Freeze the authority already checked by the caller inside the audited transaction.

    The assignment, if any, belongs to the actor. A manager's newly assigned employee
    is the event target, never the actor responsible for the transfer.
    """
    context = DecisionContext.objects.create(
        actor=request.actor, actor_role=request.actor.role, action=action, decided_at=at,
        client_id=case.client_id, engagement=case, scope_version_id=case.scope_version_id,
        authorization_id=authorization_id, assignment_id=assignment_id,
    )
    request.decision_context_id = context.pk


def recorded_write(request, live, action, key, version, body, model, apply):
    """Authorize before calling. Replay references before checking a changed version."""
    actor = request.actor
    fingerprint = digest("intent", json.dumps([action,request.path,version,body], sort_keys=True, default=str))
    record, fresh = RequestRecord.objects.get_or_create(
        actor=actor, period_key=live.id, action=action, request_key=key,
        defaults={"body_digest":fingerprint},
    )
    if not fresh:
        if record.body_digest != fingerprint:
            raise Denied("key_conflict", 409)
        if record.state != "committed":
            raise Denied("pending" if record.state == "pending" else "invalid_transition",409)
        request.replay = True
        return model.objects.get(pk=record.result_ref)
    # A validated but rejected decision must keep its key. The inner savepoint
    # rolls back account effects, while the outer transaction records the refusal.
    try:
        with transaction.atomic():
            result = apply()
    except Denied as refusal:
        finish(record, "rejected", None)
        return refusal
    record.context_id = getattr(request,"decision_context_id",None)
    finish(record, "committed", result.pk)
    return result


def finish(record, state, reference):
    record.state = state
    record.result_ref = reference
    record.finished_at = timezone.now()
    record.version += 1
    record.save(update_fields=["state","result_ref","finished_at","version","context_id"])


def apply_change(action, body, target_id, version):
    contacts = {key: body[key] for key in ("email", "phone", "digital_address") if key in body}
    if action == "createAccount":
        login = body["login"].strip().lower()
        if Account.objects.filter(login=login).exists():
            raise Denied("invalid",422,field="login")
        candidate = Account(login=login, display_name=body["display_name"],role=body["role"])
        try:
            validate_secret(candidate, body["temporary_password"])
        except ValidationError:
            raise Denied("invalid",422,field="temporary_password") from None
        user = Account.objects.create_user(login,candidate.display_name,candidate.role,body["temporary_password"], **contacts)
    else:
        user = Account.objects.select_for_update().filter(pk=target_id).first()
        if not user:
            raise Denied("not_found",404)
        require_version(user,version)
        if user.is_active and not body["is_active"]:
            if user.role == Account.Role.MANAGER and not Account.objects.filter(
                role=Account.Role.MANAGER,is_active=True
            ).exclude(pk=user.pk).exists():
                raise Denied("invalid_transition",409)
            ActiveSession.objects.filter(account=user).delete()
            user.session_epoch += 1
        user.display_name = body["display_name"].strip()
        user.is_active = body["is_active"]
        user.version += 1
        for field, value in contacts.items():
            setattr(user, field, value)
        user.save(update_fields=["display_name","is_active","version","session_epoch", *contacts])
    return user
