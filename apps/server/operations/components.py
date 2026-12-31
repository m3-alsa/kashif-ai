"""Manager-only projections and versioned changes to local reader policy."""
import re

from django.conf import settings
from . import maintenance

from django.db.models import Count, Q
from django.utils import timezone

from access.api.inputs import identifier, json_body, number
from access.services import Denied, recorded_write, require_version
from evidence.models import ReaderProfile
from evidence.services import change, find
from workflow.models import Effect, Job, JobLease, Operation, OutboxEvent
from .models import AuditEvent, Component, HealthMeasurement
from .public import exposed, parse_options
from .registry import measured, stale

PAGES = {"components", "measurements", "componentImpact"}
DETAIL = {"componentSettings", "updateComponent", "diagnostics"}
REASONS = {"maintenance", "quality_review", "monitoring_policy", "return_to_service"}


def control_state(row):
    if "maintenance_at" not in row.settings:
        return "idle"
    when = maintenance.timestamp(row.settings.get("maintenance_at"))
    if not when:
        return "idle"
    # A later restart or failed sample must not erase an already observed recovery.
    now = timezone.now()
    observations = HealthMeasurement.objects.filter(
        component=row, measured_at__gte=when, measured_at__lt=when+maintenance.WINDOW
    ).values_list("metrics", flat=True)
    for metrics in observations:
        if maintenance.status(row.settings, metrics.get("service_started"), now) == "observed":
            return "observed"
    return maintenance.status(row.settings, None, now)


def component_view(row, readers, counts=None):
    result = dict(id=row.pk, code=row.code, kind=row.kind, release=row.release,
                  active=row.active, version=row.version, contract_version=row.contract_version,
                  readiness=row.last_state or "unknown", measured_at=row.last_time, stale=stale(row))
    control = maintenance.action_for(row.code, settings.ENVIRONMENT)
    if control:
        result.update(control=control, control_state=control_state(row),
                      requested_at=row.settings.get("maintenance_at"))
    if row.code=="assistant.local":
        from reviews.models import SuggestionRequest
        pending = SuggestionRequest.objects.filter(state="queued")
        oldest = pending.order_by("created_at").first()
        sample = HealthMeasurement.objects.filter(component=row,measured_at=row.last_time,
                                                  metrics__version=row.version).first()
        if not sample or not row.active:
            result.update(readiness="unknown",stale=True)
        result.update(waiting=pending.count(),
                      wait_seconds=max(0,int((timezone.now()-oldest.created_at).total_seconds())) if oldest else 0,
                      diagnostic=sample.metrics.get("diagnostic","unknown") if sample and row.active else "unknown")
    if row.kind == "reader":
        reader = readers.get(row.settings.get("reader_profile_id"))
        if reader:
            total = (counts.get(reader.pk, 0) if counts is not None else
                     Operation.objects.filter(profile_version__profile=reader).count())
            result.update(reader_id=reader.pk, reader_name=reader.name, source=reader.source, linked=total)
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
        counts = dict(Operation.objects.exclude(profile_version=None).values_list(
            "profile_version__profile_id").annotate(total=Count("pk")))
        return measured(), lambda row: component_view(row, readers, counts)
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
    sample = HealthMeasurement.objects.filter(component__code="foundation.samples").order_by("-measured_at").first()
    ready = Job.objects.filter(state="queued",available_at__lte=now)
    oldest = ready.order_by("available_at").values_list("available_at",flat=True).first()
    metrics = sample.metrics if sample and (now-sample.measured_at).total_seconds()<=90 else {}
    return dict(measured_at=now, pending=Job.objects.filter(state="queued").count(),
                  admission=metrics.get("admission","unknown"),host_cpu=metrics.get("host_cpu"),
                  host_memory=metrics.get("host_memory"),free_bytes=metrics.get("free_bytes"),
                  sampled_at=sample.measured_at if sample else None,
                  wait_seconds=max(0,int((now-oldest).total_seconds())) if oldest else 0,
                stale_leases=JobLease.objects.filter(released_at=None, expires_at__lte=now).count(),
                unconfirmed=OutboxEvent.objects.filter(confirmed_at=None).count(),
                committed_effects=Effect.objects.count())


def history(row, link):
    """Return the latest successful policy changes. Never include user-provided free text."""
    targets = Q(object_type="component", object_ref=row.pk, action="updateComponent")
    if link:
        targets |= Q(object_type="reader_profile", object_ref=link, action="toggleReader")
    events = AuditEvent.objects.filter(targets, result="allowed").select_related("actor").order_by(
        "-occurred_at", "id")[:8]
    return [dict(actor=e.actor.display_name if e.actor else "System", occurred_at=e.occurred_at,
                 action=e.action, version=e.object_version,
                 reason=e.reason_code if e.reason_code in REASONS or e.reason_code in maintenance.ACTIONS.values() else None)
            for e in events]


def detail(request, live, action, pk):
    if action == "diagnostics":
        return diagnostics()
    current = find(Component.objects, pk=pk)
    link = current.settings.get("reader_profile_id")
    model = current.code == "assistant.local"
    editable = model or (current.kind == "reader" and bool(link))
    if action == "componentSettings":
        request.target = current
        return dict(version=current.version, values=exposed(current.settings) if editable else [],
                    defaults=exposed({}) if editable else [], history=history(current, link if editable else None))
    control = maintenance.action_for(current.code, settings.ENVIRONMENT)
    if not editable and not control:
        raise Denied("forbidden")
    body = json_body(request)
    if control:
        # Reuse the manager's versioned, audited and idempotent update boundary.
        if body != {"reason":control,"active":True,"values":[]} or body["active"] is not True:
            raise Denied("invalid",422)
        version = number(request.headers.get("X-Expected-Version", ""), 9007199254740991)

        def request_control():
            row = find(Component.objects.select_for_update(),pk=pk,code=current.code)
            require_version(row,version)
            now = timezone.now()
            previous = maintenance.timestamp(row.settings.get("maintenance_at"))
            if not row.active or control_state(row)=="pending" or (previous and (now-previous).total_seconds()<60):
                raise Denied("invalid_transition",409)
            request.audit_reason = control
            return change(row,settings={**row.settings,"maintenance_at":now.isoformat()})

        result = recorded_write(request, live, action, identifier(request, "Idempotency-Key"),
                                version, body, Component, request_control)
        if isinstance(result, Denied):
            return result
        request.target = result
        return component_view(measured().get(pk=pk), {})
    allowed = {"active","values","reason"} | ({"model_release"} if model else set())
    if model and (not isinstance(body.get("model_release"),str) or
                  not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_./:-]{0,95}",body["model_release"]) or
                  "://" in body["model_release"] or ".." in body["model_release"]):
        raise Denied("invalid",422,field="model_release")
    if (body.keys() != allowed or type(body["active"]) is not bool
            or not isinstance(body["reason"], str) or body["reason"] not in REASONS):
        raise Denied("invalid", 422)
    try:
        patch = parse_options(body["values"])
    except ValueError:
        raise Denied("invalid", 422, field="values") from None
    version = number(request.headers.get("X-Expected-Version", ""), 9007199254740991)

    def apply():
        if model:
            row = find(Component.objects.select_for_update(),pk=pk,code="assistant.local")
            require_version(row,version)
            request.audit_reason = body["reason"]
            return change(row,active=body["active"],release=body["model_release"],
                          settings={**row.settings,**patch})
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
    return component_view(measured().get(pk=pk), {} if model else {link: ReaderProfile.objects.get(pk=link)})
