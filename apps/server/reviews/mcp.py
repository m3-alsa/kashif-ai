"""Manager opt-in and the local stdio bridge. No host-supplied scope or queries."""
from datetime import timedelta
import re
from uuid import UUID

from django.db import transaction, connection
from django.utils import timezone
from rest_framework import serializers as s

from access.api import capabilities
from access.api.inputs import json_body, payload
from access.mandates import found, require
from access.services import Denied, digest
from operations.models import Component
from . import assistance, mcp_counts
from .models import McpGrant

MANAGE = {"mcpSettings", "issueMcpGrant", "activateMcpGrant", "revokeMcpGrant"}
HOSTS = ("lm-studio", "LM Studio", "lmstudio")
PROTOCOLS = ("2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25")
VERSION = re.compile(r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}")
PENDING = ("pending_id", "pending_resource", "pending_until")


class Issue(s.Serializer):
    period_id = s.UUIDField()
    minutes = s.IntegerField()
    resources = s.ListField(child=s.ChoiceField(choices=mcp_counts.EXAMPLE), min_length=1, max_length=2)

    def validate_resources(self, values):
        require(len(set(values)) == len(values), "resources")
        return [key for key in mcp_counts.EXAMPLE if key in values]


class Activation(s.Serializer):
    reviewed = s.BooleanField()


def model():
    return assistance.status(), Component.objects.values_list("version", flat=True).get(code=assistance.CODE)


def state(grant, case, status, version):
    if grant.revoked_at:
        return "revoked"
    if grant.expires_at <= timezone.now():
        return "expired"
    if case is None or case.scope_version_id != grant.scope_version_id:
        return "blocked"
    if grant.model_version is not None:
        return "active" if status["ready"] and grant.model_version == version else "blocked"
    return "verified" if grant.read_tested and grant.cancel_tested else "probe"


def settings_view():
    status, version = model()
    eligible = {}
    assignments = []
    for period in capabilities.assignments("reviewer"):
        case = capabilities.current(period)
        if case:
            eligible[period.pk] = case
            assignments.append(dict(period_id=period.pk, display_name=period.account.display_name,
                                    engagement_id=case.pk, reference=case.reference))
    rows = McpGrant.objects.select_related("assignment__account", "assignment__engagement").order_by("-created_at")
    grants = [dict(id=g.pk, period_id=g.assignment_id, display_name=g.assignment.account.display_name,
                   reference=g.assignment.engagement.reference, resources=g.resources, expires_at=g.expires_at,
                   last_used_at=g.last_used_at, state=state(g, eligible.get(g.assignment_id), status, version),
                   host=g.host, host_version=g.host_version, protocol=g.protocol, read_tested=g.read_tested)
              for g in rows]
    return dict(**status, assignments=assignments, grants=grants, example=mcp_counts.EXAMPLE)


def clear(grant):
    grant.pending_id = grant.pending_resource = grant.pending_until = None


def manage(request, live, action, pk):
    if action == "mcpSettings":
        return settings_view()
    issue = action == "issueMcpGrant"
    schema = Issue if issue else Activation if action == "activateMcpGrant" else None
    body = payload(request, action, schema)

    def apply(secret):
        if issue:
            period = found(capabilities.assignments("reviewer"), pk=body["period_id"])
            case = capabilities.current(period)
            expires = capabilities.expiry(period, case, body["minutes"])
            return McpGrant.objects.create(assignment=period, issuer=request.actor, scope_version=case.scope_version,
                resources=body["resources"], expires_at=expires, token_digest=digest("mcp", secret))
        grant = found(McpGrant.objects, pk=pk)
        if action == "revokeMcpGrant":
            if not grant.revoked_at:
                clear(grant)
                grant.revoked_at = timezone.now()
                grant.save(update_fields=["revoked_at", *PENDING])
            return grant
        require(body["reviewed"], "reviewed")
        period = found(capabilities.assignments("reviewer"), pk=grant.assignment_id)
        case = capabilities.current(period)
        status, version = model()
        require(status["ready"] and state(grant, case, status, version) == "verified")
        require(not grant.pending_until or grant.pending_until <= timezone.now())
        # Freeze authorized counts only once. Never recompute with model parameters.
        with connection.cursor() as cursor:
            cursor.execute("SET LOCAL statement_timeout = '1500ms'")
        history = McpGrant.objects.filter(assignment__engagement=case, snapshot__isnull=False)
        grant.snapshot = mcp_counts.snapshot(case, grant.resources, history.values_list("snapshot", flat=True))
        require(grant.expires_at > timezone.now())
        clear(grant)
        grant.model_version = version
        grant.save(update_fields=["model_version", "snapshot", *PENDING])
        return grant

    return capabilities.decision(request, live, action, body, McpGrant, apply, issue=issue)


def message(request):
    if len(request.body) > 1024:
        raise Denied("too_large", 413)
    body = json_body(request)
    if (set(body) != {"event","host","host_version","protocol","resource","request_id"}
            or body["event"] not in ("list","read","confirm","cancel")
            or body["host"] not in HOSTS or body["protocol"] not in PROTOCOLS
            or not isinstance(body["host_version"], str) or not VERSION.fullmatch(body["host_version"])
            or not isinstance(body["request_id"], str)
            or (body["resource"] is not None if body["event"] == "list"
                else body["resource"] not in tuple(mcp_counts.EXAMPLE))):
        raise Denied("invalid", 422)
    try:
        body["request_id"] = UUID(body["request_id"])
    except ValueError:
        raise Denied("invalid", 422) from None
    request.mcp_action = "mcp." + body["event"] + "." + (body["resource"] or "resources")
    return body


def authorize(request, body):
    grant = capabilities.authenticate(request, McpGrant.objects, "mcp", "reviewer")
    identity = body["host"], body["host_version"], body["protocol"]
    if grant.host is None and body["event"] == "list":
        grant.host, grant.host_version, grant.protocol = identity
        grant.save(update_fields=["host","host_version","protocol"])
    if (identity != (grant.host, grant.host_version, grant.protocol)
            or body["resource"] and body["resource"] not in grant.resources):
        raise Denied("forbidden")
    if grant.model_version is not None:
        status, version = model()
        if not status["ready"] or grant.model_version != version:
            raise Denied("forbidden")
    return grant


def prepare(request):
    """Reserve a cancellable read. Do not hold directory locks while preparing a reply."""
    body = request.mcp_message = message(request)
    if body["event"] != "read":
        return
    with transaction.atomic():
        grant = authorize(request, body)
        now = timezone.now()
        if grant.pending_until and grant.pending_until > now:
            raise Denied("pending", 409)
        grant.pending_id = body["request_id"]
        grant.pending_resource = body["resource"]
        grant.pending_until = now + timedelta(seconds=8)
        grant.save(update_fields=PENDING)
    source = mcp_counts.EXAMPLE if grant.model_version is None else grant.snapshot
    # Revalidate the stored projection as untrusted data before the final scope check.
    request.mcp_result = mcp_counts.release(source, [])[body["resource"]]


def bridge(request):
    """A separate confirmation immediately precedes stdio delivery, including retries."""
    body = request.mcp_message
    grant = authorize(request, body)
    event = body["event"]
    probe = grant.model_version is None
    now = timezone.now()
    if event != "list":
        if (grant.pending_id != body["request_id"] or grant.pending_resource != body["resource"]
                or not grant.pending_until or grant.pending_until <= now):
            raise Denied("forbidden")
        if event in ("confirm","cancel"):
            if probe:
                if event == "confirm":
                    grant.read_tested = True
                elif grant.read_tested:
                    grant.cancel_tested = True
            clear(grant)
            grant.save(update_fields=["read_tested","cancel_tested", *PENDING])
    grant.last_used_at = now
    grant.save(update_fields=["last_used_at"])
    data = getattr(request, "mcp_result", None)
    return dict(mode="probe" if probe else "active", resources=grant.resources,
                data=data, withheld=event == "read" and data is None)
