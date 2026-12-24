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


class BackupSchedule(Versioned):
    """The destination is a registered identifier, never an uploaded path."""
    destination_ref = models.UUIDField()
    cadence = models.CharField(max_length=32)
    weekday = models.IntegerField(null=True)
    local_time = models.TimeField()
    zone = models.CharField(max_length=64)
    keep_count = models.IntegerField(db_default=3)
    enabled = models.BooleanField(db_default=True)
    next_run_at = models.DateTimeField(null=True)
    manager = reference("access.Account")

    class Meta:
        db_table = "k_backup_schedule"


class BackupAttempt(Versioned):
    schedule = reference(BackupSchedule,null=True)
    manager = reference("access.Account",null=True)
    job = reference("workflow.Job")
    destination_ref = models.UUIDField()
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)
    state = models.CharField(max_length=32,db_default="running")
    reason_code = models.CharField(max_length=80,null=True)

    class Meta:
        db_table = "k_backup_attempt"


class BackupBundle(Versioned):
    manifest_ref = models.UUIDField()
    manifest_digest = models.CharField(max_length=64)
    source = models.CharField(max_length=32)
    attempt = reference(BackupAttempt,null=True)
    storage_key = models.UUIDField()
    format_version = models.IntegerField()
    schema_release = models.CharField(max_length=64)
    cutoff_at = models.DateTimeField()
    verified_at = models.DateTimeField()
    verified_by = reference("access.Account",null=True)
    removed_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_backup_bundle"


class ManifestItem(Record):
    bundle = reference(BackupBundle)
    kind = models.CharField(max_length=64)
    original_ref = models.UUIDField()
    size_bytes = models.BigIntegerField()
    sha256 = models.CharField(max_length=64)

    class Meta:
        db_table = "k_manifest_item"


class RestoreAttempt(Versioned):
    """Restoration targets are isolated. No transition enables application access."""
    bundle = reference(BackupBundle)
    job = reference("workflow.Job")
    target_ref = models.UUIDField()
    manager = reference("access.Account")
    confirmed_at = models.DateTimeField()
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)
    state = models.CharField(max_length=32,db_default="running")

    class Meta:
        db_table = "k_restore_attempt"


class RestoreCheck(Record):
    restore = reference(RestoreAttempt)
    kind = models.CharField(max_length=64)
    resource_ref = models.UUIDField(null=True)
    source_ref = models.UUIDField(null=True)
    covered_until = models.DateTimeField(null=True)
    checked_at = models.DateTimeField()
    reviewer = reference("access.Account")
    outcome = models.CharField(max_length=32)
    reason = models.TextField()

    class Meta:
        db_table = "k_restore_check"
