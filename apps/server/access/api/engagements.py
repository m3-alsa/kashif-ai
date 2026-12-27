"""D03.3 input contracts and explicit role-specific projections."""
from django.db.models import Q
from rest_framework import serializers as s

from access import mandates
from access.models import Account, Assignment, Authorization, Client, Engagement, ScopeVersion
from access.services import Denied, record_authority, recorded_write
from .inputs import identifier, payload


class UtcTime(s.DateTimeField):
    def to_internal_value(self, value):
        if not value.endswith("Z") or "T" not in value:
            self.fail("invalid", format="UTC")
        return super().to_internal_value(value)


class Labels(s.ListField):
    def __init__(self, **kwargs):
        super().__init__(child=s.CharField(max_length=240), max_length=500, **kwargs)

    def to_internal_value(self, data):
        return list(dict.fromkeys(super().to_internal_value(data)))


class NewClient(s.Serializer):
    name = s.CharField(max_length=240)
    reference = s.CharField(max_length=48)


class EditClient(s.Serializer):
    name = s.CharField(max_length=240)
    active = s.BooleanField()


class Grant(s.Serializer):
    contract_ref = s.CharField(max_length=128)
    grantor = s.CharField(max_length=160)
    purpose = s.ChoiceField(choices=["assessment", "delivery", "followup", "risk"])
    scope = Labels(allow_empty=False)
    recipient_ref = s.CharField(max_length=180, required=False)
    starts_at = UtcTime()
    ends_at = UtcTime()


class Draft(NewClient):
    starts_at = UtcTime(required=False)
    ends_at = UtcTime(required=False)
    dictionary_version_id = s.UUIDField(required=False)


class Scope(s.Serializer):
    authorization_id = s.UUIDField()
    limits = Labels(allow_empty=False)
    exclusions = Labels()
    targets = s.ListField(child=s.DictField(), required=False)


class Reason(s.Serializer):
    reason = s.CharField(max_length=4000)


class Assign(Reason):
    account_id = s.UUIDField()
    role = s.ChoiceField(choices=["analyst", "reviewer"])


class Activate(s.Serializer):
    scope_id = s.UUIDField()
    dictionary_version_id = s.UUIDField()
    analyst_assignment_id = s.UUIDField()
    reviewer_assignment_id = s.UUIDField()


WRITES = {
    "createClient":(NewClient, Client), "updateClient":(EditClient, Client),
    "grant":(Grant, Authorization), "revoke":(Reason, Authorization),
    "createEngagement":(Draft, Engagement), "editEngagement":(Draft, Engagement),
    "addScope":(Scope, ScopeVersion), "assign":(Assign, Assignment),
    "activate":(Activate, Engagement), "cancelEngagement":(Reason, Engagement),
}
CREATES = {"createClient", "createEngagement", "grant", "addScope", "assign"}
VERSIONED = set(WRITES) - {"createClient", "grant", "createEngagement"}
PAGES = {"listClients", "listEngagements", "grants", "assignments"}


def project(row, live, *, manager=False):
    if isinstance(row, Client):
        return dict(id=row.pk, name=row.name, reference=row.reference, active=row.active, version=row.version)
    if isinstance(row, ScopeVersion):
        data = dict(id=row.pk, revision=row.revision, authorization_id=row.authorization_id,
                    limits=row.limits["items"], exclusions=row.exclusions["items"], effective_at=row.effective_at)
        if manager and row.targets:
            data["targets"] = row.targets
        return data
    data = dict(id=row.pk, starts_at=row.starts_at, ends_at=row.ends_at, version=row.version)
    if isinstance(row, Authorization):
        return dict(data, contract_ref=row.contract_ref, revision=row.revision, purpose=row.purpose,
                    grantor=row.grantor, scope=row.scope["items"], recipient_ref=row.recipient_ref,
                    revoked_at=row.revoked_at)
    if isinstance(row, Assignment):
        return dict(data, account_id=row.account_id, role=row.role)
    return dict(data, client_id=row.client_id, client_name=row.client.name, name=row.name,
                reference=row.reference, status=row.status, scope_id=row.scope_version_id,
                dictionary_version_id=row.dictionary_version_id, period_id=getattr(row, "period", live.pk))


def listing(actor, live, action, pk, term):
    if action == "listClients":
        rows = Client.objects.filter(Q(name__icontains=term) | Q(reference__icontains=term))
    elif action == "listEngagements":
        rows = mandates.readable(actor).filter(Q(name__icontains=term) | Q(reference__icontains=term)
                                              | Q(client__name__icontains=term))
    elif action == "grants":
        rows = Authorization.objects.filter(client=mandates.found(Client.objects, pk=pk))
    else:
        rows = Assignment.objects.filter(engagement=mandates.found(Engagement.objects, pk=pk))
    return rows, lambda item: project(item, live)


def detail(request, live, action, pk):
    row = mandates.found(mandates.readable(request.actor), pk=pk)
    # Clients may pin a read to its original interval when reopening a workspace.
    if "X-Period-ID" in request.headers and identifier(request, "X-Period-ID") != getattr(row, "period", live.pk):
        raise Denied("forbidden")
    if action == "scope":
        if not row.scope_version_id:
            raise Denied("not_found", 404)
        row = row.scope_version
    request.target = row
    return project(row, live, manager=request.actor.role == Account.Role.MANAGER)


def write(request, live, action, pk, version):
    schema, model = WRITES[action]
    data = payload(request, action, schema)
    key = identifier(request, "Idempotency-Key")

    def apply():
        row = mandates.decide(request.actor, action, pk, data, version)
        if action == "assign" and row.engagement.status == "active":
            case = row.engagement
            record_authority(request, action, case, case.scope_version.authorization_id, row.starts_at)
        return row

    result = recorded_write(request, live, action, key, version, data, model, apply)
    if isinstance(result, Denied):
        return result
    request.target = result
    return project(result, live, manager=request.actor.role == Account.Role.MANAGER)
