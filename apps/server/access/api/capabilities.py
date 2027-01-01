"""Shared checks for short-lived, purpose-separated local capabilities."""
from datetime import timedelta
import re
import secrets

from django.conf import settings
from django.db.models import Q
from django.utils import timezone

from access.mandates import require, visible
from access.models import Assignment
from access.services import Denied, digest, lock_directory, recorded_write
from .inputs import identifier


def assignments(role):
    now = timezone.now()
    return Assignment.objects.select_related("account").filter(
        role=role, starts_at__lte=now, account__is_active=True, account__must_change_password=False,
        account__role=role).filter(Q(ends_at=None) | Q(ends_at__gt=now))


def current(period):
    return visible(period.account).filter(pk=period.engagement_id, period=period.pk).first()


def expiry(period, case, minutes):
    require(case is not None)
    require(minutes in (15, 30, 60), "minutes")
    return min(timezone.now()+timedelta(minutes=minutes), case.ends_at,
               case.scope_version.authorization.ends_at, period.ends_at or case.ends_at)


def decision(request, live, action, body, model, apply, *, issue=False):
    """The replay ledger only keeps a reference. Never return a regenerated secret."""
    secret = secrets.token_urlsafe(32) if issue else None
    grant = recorded_write(request, live, action, identifier(request, "Idempotency-Key"),
                           None, body, model, lambda: apply(secret))
    if isinstance(grant, Denied):
        return grant
    request.target = grant
    if issue:
        return dict(id=grant.pk, token=None if getattr(request, "replay", False) else secret)
    return dict(id=grant.pk)


def authenticate(request, rows, purpose, role):
    """Hold the same lock as handoff and revocation, including on retries."""
    auth = re.fullmatch(r"Bearer ([A-Za-z0-9_-]{43})", request.headers.get("Authorization", ""))
    if settings.SESSION_COOKIE_NAME in request.COOKIES or not auth:
        raise Denied("forbidden")
    lock_directory()
    grant = rows.select_related("assignment__account").filter(
        token_digest=digest(purpose, auth[1]), revoked_at=None, expires_at__gt=timezone.now(),
        assignment__role=role, assignment__account__is_active=True, assignment__account__role=role,
        assignment__account__must_change_password=False).first()
    case = current(grant.assignment) if grant else None
    if not case or case.scope_version_id != grant.scope_version_id:
        raise Denied("forbidden")
    request.actor = grant.assignment.account
    request.target = grant
    return grant
