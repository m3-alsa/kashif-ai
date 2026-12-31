"""Client and engagement decisions. All writes run inside the audited request transaction."""
from dataclasses import asdict

from django.db.models import Case, Exists, When, F, Max, OuterRef, Q, Subquery
from django.utils import timezone

from knowledge.models import DictionaryVersion
from .models import Account, Assignment, Authorization, Client, Engagement, ScopeVersion
from .scope_targets import ScopeTarget, validate_labels
from .services import Denied, require_version


def require(condition, field=None):
    if not condition:
        if field:
            raise Denied("invalid", 422, field=field)
        raise Denied("invalid_transition", 409)


def found(rows, **filters):
    row = rows.filter(**filters).first()
    if row is None:
        raise Denied("not_found", 404)
    return row


def visible(actor):
    """Filter by both time windows, current permit and assignment before counting."""
    rows = Engagement.objects.select_related("client", "scope_version")
    if actor.role == Account.Role.MANAGER:
        return rows
    now = timezone.now()
    periods = Assignment.objects.filter(
        engagement_id=OuterRef("pk"), account=actor, role=actor.role, starts_at__lte=now,
    ).filter(Q(ends_at__isnull=True) | Q(ends_at__gt=now))
    return rows.annotate(period=Subquery(periods.values("id")[:1])).filter(
        status="active", client__active=True, starts_at__lte=now, ends_at__gt=now,
        period__isnull=False, scope_version__effective_at__lte=now,
        scope_version__authorization__purpose="assessment",
        scope_version__authorization__revoked_at__isnull=True,
        scope_version__authorization__starts_at__lte=now,
        scope_version__authorization__ends_at__gt=now,
    )


def readable(actor):
    """Only the final assessment period grants archive reads. No follow-up joins."""
    if actor.role=="manager":
        return visible(actor)
    periods = Assignment.objects.filter(engagement_id=OuterRef("pk"),account=actor,
        role=actor.role,ends_at=OuterRef("closed_at"),starts_at__lt=OuterRef("closed_at"))
    archive = Engagement.objects.filter(status="closed",client__active=True,
        scope_version__authorization__revoked_at=None).filter(Exists(periods))
    return Engagement.objects.select_related("client","scope_version").filter(
        Q(pk__in=visible(actor).values("pk"))|Q(pk__in=archive.values("pk"))).annotate(
        period=Case(When(status="closed",then=Subquery(periods.values("pk")[:1])),
                    default=Subquery(visible(actor).filter(pk=OuterRef("pk")).values("period")[:1])))


def valid_at(grant, now):
    return (grant.purpose == "assessment" and not grant.revoked_at
            and grant.starts_at <= now < grant.ends_at)


def bump(row, **changes):
    for key, value in changes.items():
        setattr(row, key, value)
    row.version += 1
    row.save(update_fields=[*changes, "version"])
    return row


def issue(client, actor, data):
    """The client lock serializes revision allocation even before the first grant."""
    require(data["ends_at"] > data["starts_at"], "ends_at")
    require((data["purpose"] == "delivery") == ("recipient_ref" in data), "recipient_ref")
    prior = Authorization.objects.filter(client=client, contract_ref=data["contract_ref"],
                                         purpose=data["purpose"]).aggregate(last=Max("revision"))
    return Authorization.objects.create(client=client, recorded_by=actor, revision=(prior["last"] or 0)+1,
                                        **{**data, "scope":{"items":data["scope"]}})


def draft_fields(client, data, exclude=None):
    require(not Engagement.objects.filter(client=client, reference=data["reference"])
            .exclude(pk=exclude).exists(), "reference")
    start, end = data.get("starts_at"), data.get("ends_at")
    require(not end or (start and start < end), "ends_at")
    edition = data.get("dictionary_version_id")
    if edition:
        require(DictionaryVersion.objects.filter(pk=edition, state="published").exists(),
                "dictionary_version_id")
    return dict(name=data["name"], reference=data["reference"], starts_at=start,
                ends_at=end, dictionary_version_id=edition)


def pin_scope(row, user, data):
    """Use exact authorized labels. Never infer rights from prefixes or partial matches."""
    permit = Authorization.objects.select_for_update().filter(
        pk=data["authorization_id"], client=row.client).first()
    now = timezone.now()
    require(permit and valid_at(permit, now), "authorization_id")
    limits = set(data["limits"])
    require(limits <= set(permit.scope["items"]), "limits")
    require(not limits.intersection(data["exclusions"]), "exclusions")
    # Validate even unselected limits and scopes without explicit targets.
    for field in ("limits", "exclusions"):
        try:
            validate_labels(data[field])
        except ValueError:
            raise Denied("invalid", 422, field=field) from None
    # Validate the entire set before inserting the immutable revision or moving its pointer.
    try:
        targets = [asdict(ScopeTarget.parse(item, limits, data["exclusions"]))
                   for item in data.get("targets", [])]
    except ValueError:
        raise Denied("invalid", 422, field="targets") from None
    scope = ScopeVersion.objects.create(
        engagement=row, client=row.client, authorization=permit, created_by=user, effective_at=now,
        revision=row.scope_version.revision+1 if row.scope_version_id else 1,
        limits={"items":data["limits"]}, exclusions={"items":data["exclusions"]}, targets=targets)
    bump(row, scope_version=scope)
    return scope


def handoff(row, actor, data):
    """Close the old interval at exactly the instant the new one begins."""
    person = Account.objects.select_for_update().filter(
        pk=data["account_id"], is_active=True, role=data["role"]).first()
    require(person, "account_id")
    at = timezone.now()
    if row.status == "active":
        require(row.starts_at <= at < row.ends_at)
    Assignment.objects.filter(engagement=row, role=data["role"], ends_at=None).update(
        ends_at=at, version=F("version")+1)
    new = Assignment.objects.create(engagement=row, assigned_by=actor, starts_at=at, **data)
    if row.status=="active":
        from operations.inbox import deliver
        deliver(new,"assignment_changed","assigned")
    bump(row)
    return new


def activate(row, permit, data):
    """Check the IDs seen by the manager again after locking this draft."""
    require(row.scope_version_id and data["scope_id"] == row.scope_version_id)
    require(row.dictionary_version_id == data["dictionary_version_id"])
    require(DictionaryVersion.objects.select_for_update().filter(
        pk=row.dictionary_version_id, state="published").exists())
    active = {a.role:a for a in Assignment.objects.filter(engagement=row, ends_at=None)
              .select_related("account")}
    now = timezone.now()
    require(row.starts_at and row.ends_at and permit and valid_at(permit, now))
    require(permit.starts_at <= row.starts_at <= now < row.ends_at <= permit.ends_at)
    for role in ("analyst", "reviewer"):
        person = active.get(role)
        require(person and person.pk == data[role+"_assignment_id"] and person.starts_at <= now
                and person.account.is_active and person.account.role == role)
    require(active["analyst"].account_id != active["reviewer"].account_id)
    from operations.inbox import deliver
    for period in active.values():
        deliver(period,"assignment_started","assigned")
    return bump(row, status="active")


def decide(actor, action, pk, data, version):
    """Always take the client lock before its engagement or grant, including revocation."""
    if action == "createClient":
        require(not Client.objects.filter(reference=data["reference"]).exists(), "reference")
        return Client.objects.create(**data)

    if action in ("updateClient", "grant", "createEngagement"):
        client_id = pk
    else:
        model = Authorization if action == "revoke" else Engagement
        client_id = found(model.objects.only("client_id"), pk=pk).client_id
    client = found(Client.objects.select_for_update(), pk=client_id)
    if action == "updateClient":
        require_version(client, version)
        return bump(client, **data)
    if action == "revoke":
        permit = found(Authorization.objects.select_for_update(), pk=pk, client=client)
        require_version(permit, version)
        require(permit.revoked_at is None)
        return bump(permit, revoked_at=timezone.now(), revoke_reason=data["reason"])
    if action != "cancelEngagement":
        require(client.active)
    if action == "grant":
        return issue(client, actor, data)
    if action == "createEngagement":
        return Engagement.objects.create(client=client, created_by=actor, **draft_fields(client, data))

    row = found(Engagement.objects.select_for_update(), pk=pk, client=client)
    require_version(row, version)
    require(row.status == "draft" or (row.status == "active" and action in ("assign","cancelEngagement")))
    if action == "cancelEngagement":
        Assignment.objects.filter(engagement=row, ends_at=None).update(
            ends_at=timezone.now(), version=F("version")+1)
        return bump(row, status="cancelled")
    if action == "addScope":
        return pin_scope(row, actor, data)
    permit = row.scope_version.authorization if row.scope_version_id else None
    if permit:
        require(valid_at(permit, timezone.now()))
    if action == "editEngagement":
        return bump(row, **draft_fields(client, data, row.pk))
    if action == "assign":
        return handoff(row, actor, data)
    if action == "activate":
        return activate(row, permit, data)
    raise Denied("not_found", 404)
