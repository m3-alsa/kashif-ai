"""Manager-only projections and versioned changes to local reader policy."""
from django.utils import timezone

from access.api.inputs import identifier, json_body, number
from access.services import Denied, recorded_write, require_version
from evidence.models import ReaderProfile
from evidence.services import change, find
from workflow.models import Effect, Job, JobLease, Operation, OutboxEvent
from .models import Component, HealthMeasurement
from .public import exposed, parse_options
from .registry import measured, stale

PAGES = {"components", "measurements", "componentImpact"}
DETAIL = {"componentSettings", "updateComponent", "diagnostics"}
REASONS = {"maintenance", "quality_review", "monitoring_policy", "return_to_service"}


def component_view(row, readers):
    result = dict(id=row.pk, code=row.code, kind=row.kind, release=row.release,
                  active=row.active, version=row.version, contract_version=row.contract_version,
                  readiness=row.last_state or "unknown", measured_at=row.last_time, stale=stale(row))
    if row.kind == "reader":
        reader = readers.get(row.settings.get("reader_profile_id"))
        if reader:
            result.update(reader_id=reader.pk, reader_name=reader.name, source=reader.source)
    return result


def health_view(row):
    return dict(measured_at=row.measured_at, readiness=row.readiness,
                cpu_pct=float(row.cpu_pct) if row.cpu_pct is not None else None,
                memory_bytes=row.memory_bytes, free_bytes=row.free_bytes)


def impact_view(row):
    """Use the immutable pin, including retired revisions used by historical work."""
    return dict(id=row.pk, engagement_id=row.engagement_id, engagement=row.engagement.name,
                task_id=row.task_id, task=row.task.name, task_state=row.task.state,
                position=row.position, revision=row.profile_version.revision,
                release=row.profile_version.reader_release, state=row.state)


def listing(action, pk):
    if action == "components":
        readers = {str(r.pk): r for r in ReaderProfile.objects.only("name", "source")}
        return measured(), lambda row: component_view(row, readers)
    row = find(Component.objects, pk=pk)
    if action == "measurements":
        return HealthMeasurement.objects.filter(component=row), health_view
    link = row.settings.get("reader_profile_id")
    if row.kind != "reader" or not link:
        return Operation.objects.none(), impact_view
    return Operation.objects.filter(profile_version__profile_id=link).select_related(
        "engagement", "task", "profile_version"), impact_view


def diagnostics():
    now = timezone.now()
    return dict(measured_at=now, pending=Job.objects.filter(state="queued").count(),
                stale_leases=JobLease.objects.filter(released_at=None, expires_at__lte=now).count(),
                unconfirmed=OutboxEvent.objects.filter(confirmed_at=None).count(),
                committed_effects=Effect.objects.count())


def detail(request, live, action, pk):
    if action == "diagnostics":
        return diagnostics()
    current = find(Component.objects, pk=pk)
    link = current.settings.get("reader_profile_id")
    editable = current.kind == "reader" and bool(link)
    if action == "componentSettings":
        request.target = current
        return dict(version=current.version, values=exposed(current.settings) if editable else [],
                    defaults=exposed({}) if editable else [])
    if not editable:
        raise Denied("forbidden")
    body = json_body(request)
    if (body.keys() != {"active", "values", "reason"} or type(body["active"]) is not bool
            or not isinstance(body["reason"], str) or body["reason"] not in REASONS):
        raise Denied("invalid", 422)
    try:
        patch = parse_options(body["values"])
    except ValueError:
        raise Denied("invalid", 422, field="values") from None
    version = number(request.headers.get("X-Expected-Version", ""), 9007199254740991)

    def apply():
        # Same lock order as the reading library. Neither path changes a pinned revision.
        reader = find(ReaderProfile.objects.select_for_update(), pk=link)
        row = find(Component.objects.select_for_update(), pk=pk, kind="reader",
                   settings__reader_profile_id=link)
        require_version(row, version)
        if reader.active != body["active"]:
            change(reader, active=body["active"])
        request.audit_reason = body["reason"]
        return change(row, active=body["active"], settings={**row.settings, **patch})

    result = recorded_write(request, live, action, identifier(request, "Idempotency-Key"),
                            version, body, Component, apply)
    if isinstance(result, Denied):
        return result
    request.target = result
    return component_view(measured().get(pk=pk), {link: ReaderProfile.objects.get(pk=link)})
