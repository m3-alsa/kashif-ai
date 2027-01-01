"""Eight API02 operations for local reading definitions, independent of file ingestion."""
from operations.registry import measured, stale
from rest_framework import serializers as s

from access.api.inputs import identifier, json_body, payload
from access.services import Denied, recorded_write
from .contracts import PACKAGES, inputs
from .models import ProfileVersion, ReaderProfile
from .services import available, decide, find

CREATES = {"createReader", "createProfile"}
VERSIONED = {"toggleReader", "createProfile", "editProfile", "profileTransition"}
PAGES = {"readers", "profiles"}


def extension_catalog():
    """Only a manager may review installed, pinned grammars. No install endpoint exists."""
    from .extensions import installed
    try:
        return dict(entries=list(installed().values()))
    except ValueError:
        raise Denied("unavailable",503) from None


class NewReader(s.Serializer):
    name = s.CharField(max_length=160)
    code = s.RegexField(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")
    source = s.ChoiceField(choices=list(PACKAGES))
    publish_reason = s.CharField(required=False, max_length=4000)

    def validate(self, data):
        if "publish_reason" in data and data["source"] not in ("nmap", "nuclei"):
            raise s.ValidationError({"publish_reason":"No bundled publication for this source."})
        return data


class Publication(s.Serializer):
    reason = s.CharField(max_length=4000)
    state = s.ChoiceField(choices=["published","retired","revoked"])


class Availability(s.Serializer):
    active = s.BooleanField()
    reason = s.CharField(max_length=4000)


def reader_view(row, links):
    """Link only by the explicit unique setting. A registration is not a measurement."""
    component = links.get(str(row.pk))
    stamp = component.last_time if component else None
    health = dict(active=row.active, readiness=component.last_state if stamp else "unknown",
                  measured_at=stamp, stale=stale(component),
                  current_release=component.release if component else None)
    return dict(id=row.pk, name=row.name, code=row.code, source=row.source, active=row.active,
                version=row.version, health=health)


def health_links():
    rows = measured().filter(kind="reader", settings__has_key="reader_profile_id")
    return {row.settings["reader_profile_id"]:row for row in rows
            if isinstance(row.settings.get("reader_profile_id"), str)}


def profile_view(row):
    values = inputs(row)
    values.pop("package_digest")
    return dict(id=row.pk, profile_id=row.profile_id, revision=row.revision, version=row.version,
                state=row.state, reason=row.reason, published_at=row.published_at, **values)


def listing(actor, action, parent):
    if action == "readers":
        links = health_links()
        return ReaderProfile.objects.all(), lambda row: reader_view(row, links)
    reader = find(ReaderProfile.objects, pk=parent)
    return available(reader, actor), profile_view


def detail(request, pk):
    rows = ProfileVersion.objects.all()
    if request.actor.role != "manager":
        rows = rows.exclude(state="draft")
    request.target = find(rows, pk=pk)
    return profile_view(request.target)


def write(request, live, action, pk, version):
    schemas = {"createReader":NewReader, "toggleReader":Availability, "profileTransition":Publication}
    data = payload(request, action, schemas[action]) if action in schemas else json_body(request)
    key = identifier(request, "Idempotency-Key")
    model = ReaderProfile if action in ("createReader","toggleReader") else ProfileVersion
    row = recorded_write(request, live, action, key, version, data, model,
                         lambda: decide(request.actor, action, pk, data, version))
    if isinstance(row, Denied):
        return row
    request.target = row
    return reader_view(row, health_links()) if model is ReaderProfile else profile_view(row)
