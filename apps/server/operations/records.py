"""Write-only boundary for the foundation audit and broker health samples."""
from django.db import transaction

from .models import AuditEvent, Component, HealthMeasurement


def access_event(ref, action, result, actor=None, target=None, reason=None, *, context_id=None):
    """Project authorization decisions onto the append-only, non-secret audit fields."""
    from django.utils import timezone

    AuditEvent.objects.create(
        request_ref=ref, action=action, actor=actor, result=result, reason_code=reason, context_id=context_id,
        occurred_at=timezone.now(), object_type=target._meta.db_table.removeprefix("k_") if target else None,
        object_ref=target.pk if target else None, object_version=getattr(target, "version", None),
    )


def audit(job, action, stamp, worker=None):
    """Keep this write in the caller's decision transaction, with references only."""
    AuditEvent.objects.create(
        job=job, worker_ref=worker, request_ref=job.owner_ref,
        action=action, result="allowed", occurred_at=stamp,
        object_type="job", object_ref=job.pk, object_version=job.version,
    )


@transaction.atomic
def measure(status, stamp, release="unknown", *, connected=None):
    """A successful AMQP handshake is a broker sample, not proof of work completion."""
    component, _ = Component.objects.select_for_update().get_or_create(
        code="foundation.broker",
        defaults=dict(kind="broker", release=release, settings={}, contract_version=1),
    )
    if release != "unknown" and component.release != release:
        component.release = release
        component.version += 1
        component.save(update_fields=["version", "release"])
    from .inbox import broker_cycle
    broker_cycle(component,status,stamp)
    HealthMeasurement.objects.create(
        component=component, measured_at=stamp, readiness=status,
        metrics={"contract_version": 1, **({"service_started":connected.isoformat()} if connected else {})},
    )
