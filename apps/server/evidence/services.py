"""Reader catalog changes are serialized by parent, then revision, in the audit transaction."""
from django.db import connection
from django.db.models import Max
from django.utils import timezone

from access.services import Denied, require_version
from operations.registry import Component, register
from .contracts import PACKAGES, inputs, validate
from .models import ProfileVersion, ReaderProfile


def find(rows, **conditions):
    row = rows.filter(**conditions).first()
    if row is None:
        raise Denied("not_found", 404)
    return row


def available(reader, actor):
    """Offer only active publications for new selections. Exact history is read separately."""
    rows = ProfileVersion.objects.filter(profile=reader)
    if actor.role == "manager":
        return rows
    return rows.filter(state="published", profile__active=True)


def change(row, **fields):
    for key, value in fields.items():
        setattr(row, key, value)
    row.version += 1
    row.save(update_fields=["version", *fields])
    return row


def transition(reader, row, data):
    """Publish a compatible draft atomically, leaving prior IDs and contents intact."""
    state = data["state"]
    allowed = {"draft":{"published"}, "published":{"retired","revoked"}, "retired":{"revoked"}}
    if state not in allowed.get(row.state, set()):
        raise Denied("invalid_transition", 409)
    if state == "published":
        validate(reader.source, inputs(row))
        previous = ProfileVersion.objects.select_for_update().filter(profile=reader, state="published").first()
        if previous:
            change(previous, state="retired", reason=f"Superseded by revision {row.revision}")
        data = dict(data, published_at=timezone.now())
    elif row.state == "published":
        # Invalidate a comparison opened against a publication that was just withdrawn.
        draft = ProfileVersion.objects.select_for_update().filter(profile=reader, state="draft").first()
        if draft:
            change(draft)
    change(reader)
    return change(row, **data)


def create_draft(reader, actor, data):
    """Call under the parent lock or while registering a new, uncommitted reader."""
    rows = ProfileVersion.objects.filter(profile=reader)
    if rows.filter(state="draft").exists():
        raise Denied("invalid_transition", 409)
    revision = (rows.aggregate(last=Max("revision"))["last"] or 0)+1
    fields = validate(reader.source, data)
    change(reader)
    return ProfileVersion.objects.create(profile=reader, revision=revision, author=actor, **fields)


def decide(actor, action, pk, data, version):
    if action == "createReader":
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(41001)")
        code = data["code"].lower()
        if ReaderProfile.objects.filter(code=code).exists():
            raise Denied("invalid", 422, field="code")
        reader = ReaderProfile.objects.create(manager=actor, code=code, name=data["name"], source=data["source"])
        register(reader)
        if "publish_reason" in data:
            # Manager-only opt-in. Use the exact local contract and the normal
            # publication guard in this same audited, replay-safe transaction.
            draft = create_draft(reader, actor, PACKAGES[reader.source])
            transition(reader, draft, dict(state="published", reason=data["publish_reason"]))
        return reader

    editing = action in ("editProfile", "profileTransition")
    parent = find(ProfileVersion.objects.only("profile_id"), pk=pk).profile_id if editing else pk
    reader = find(ReaderProfile.objects.select_for_update(), pk=parent)
    if not editing:
        require_version(reader, version)
        if action == "toggleReader":
            component = find(Component.objects.select_for_update(), kind="reader",
                             settings__reader_profile_id=str(reader.pk))
            change(component, active=data["active"])
            return change(reader, active=data["active"])
        return create_draft(reader, actor, data)

    row = find(ProfileVersion.objects.select_for_update(), pk=pk, profile=reader)
    require_version(row, version)
    if action == "profileTransition":
        return transition(reader, row, data)
    if row.state != "draft":
        raise Denied("invalid_transition", 409)
    return change(row, **validate(reader.source, data))
