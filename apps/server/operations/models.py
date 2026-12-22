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


class Alert(Versioned):
    """One continuous incident. Only a healthy measurement can resolve the cycle."""
    cause_key = models.CharField(max_length=128)
    severity = models.CharField(max_length=32)
    cycle = models.IntegerField()
    component = reference(Component, null=True)
    opened_at = models.DateTimeField()
    acknowledged_by = reference("access.Account", null=True)
    acknowledged_at = models.DateTimeField(null=True)
    resolved_at = models.DateTimeField(null=True)
    reason_code = models.CharField(max_length=96)

    class Meta:
        db_table = "k_alert"


class Notification(Versioned):
    """One minimal delivery per recipient and scoped event. No customer text."""
    recipient = reference("access.Account")
    alert = reference(Alert, null=True)
    event_key = models.CharField(max_length=160)
    kind = models.CharField(max_length=80)
    object_ref = models.UUIDField(null=True)
    read_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_notification"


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
