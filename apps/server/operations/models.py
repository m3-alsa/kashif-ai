"""Operations owns local health samples and immutable decision records."""
from django.db import models

from workflow.models import Record, Versioned, reference


class Component(Versioned):
    """Registered component and the version of the contract it supports."""

    code = models.CharField(max_length=64)
    kind = models.CharField(max_length=48)
    release = models.CharField(max_length=96)
    active = models.BooleanField(db_default=True)
    settings = models.JSONField()
    contract_version = models.IntegerField()

    class Meta:
        db_table = "k_component"


class HealthMeasurement(Record):
    """Missing measurements remain unknown, even when a component is enabled."""

    component = reference(Component)
    measured_at = models.DateTimeField()
    readiness = models.CharField(max_length=32)
    cpu_pct = models.DecimalField(max_digits=12, decimal_places=4, null=True)
    memory_bytes = models.BigIntegerField(null=True)
    free_bytes = models.BigIntegerField(null=True)
    metrics = models.JSONField()

    class Meta:
        db_table = "k_health_measurement"


class AuditEvent(Record):
    """Minimal system action. Decision context belongs to Access in D03."""

    context_id = models.UUIDField(null=True)
    actor = reference("access.Account", null=True)
    job = reference("workflow.Job", null=True)
    worker_ref = models.UUIDField(null=True)
    request_ref = models.UUIDField()
    action = models.CharField(max_length=96)
    object_type = models.CharField(max_length=64, null=True)
    object_ref = models.UUIDField(null=True)
    object_version = models.BigIntegerField(null=True)
    occurred_at = models.DateTimeField()
    result = models.CharField(max_length=32)
    reason_code = models.CharField(max_length=96, null=True)

    class Meta:
        db_table = "k_audit_event"
