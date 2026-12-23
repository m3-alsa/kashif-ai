"""Reader identity, administrative availability and immutable publication history."""
from django.db import models

from workflow.models import Record, Versioned, reference


class ReaderProfile(Versioned):
    """The source identifies the saved file family. Availability never implies health."""

    code = models.CharField(max_length=64)
    name = models.CharField(max_length=160)
    source = models.CharField(max_length=80)
    active = models.BooleanField(db_default=True)
    manager = reference("access.Account")

    class Meta:
        db_table = "k_reader_profile"


class ProfileVersion(Versioned):
    """Rows reference this ID permanently, including after retirement or trust withdrawal."""

    profile = reference(ReaderProfile)
    revision = models.IntegerField()
    format = models.CharField(max_length=48)
    contract_version = models.IntegerField()
    reader_release = models.CharField(max_length=80)
    package_digest = models.CharField(max_length=64)
    schema_spec = models.JSONField()
    defaults = models.JSONField()
    allowed_changes = models.JSONField()
    state = models.CharField(max_length=32, db_default="draft")
    published_at = models.DateTimeField(null=True)
    reason = models.TextField(null=True)
    author = reference("access.Account")

    class Meta:
        db_table = "k_profile_version"


class Batch(Versioned):
    """Capture the source and observation window separately from the arrival time."""
    client = reference("access.Client")
    engagement = reference("access.Engagement")
    reference_code = models.CharField(max_length=64, db_column="reference")
    origin = models.CharField(max_length=32)
    source = models.CharField(max_length=80)
    observed_at = models.DateTimeField(null=True)
    observed_until = models.DateTimeField(null=True)
    observed_zone = models.CharField(max_length=64, null=True)
    precision_kind = models.CharField(max_length=32)
    missing_reason = models.TextField(null=True)
    coverage = models.JSONField()
    completeness = models.CharField(max_length=32, db_default="unknown")
    submitted_by = reference("access.Account")

    class Meta:
        db_table = "k_batch"


class Receipt(Record):
    """Immutable identity. Even identical bytes may be separate submissions."""
    batch = reference(Batch)
    engagement = reference("access.Engagement")
    number = models.BigIntegerField()
    request = reference("access.RequestRecord")
    ordinal = models.IntegerField(db_default=1)
    submitted_by = reference("access.Account")
    received_at = models.DateTimeField()
    original_name = models.CharField(max_length=255)
    size_bytes = models.BigIntegerField()
    sha256 = models.CharField(max_length=64)
    storage_key = models.UUIDField()
    media_type = models.CharField(max_length=128)

    class Meta:
        db_table = "k_receipt"


class WorkingCopy(Versioned):
    """Each preparation gets a fresh storage key and a distinct attempt number."""
    receipt = reference(Receipt)
    job = reference("workflow.Job")
    engagement = reference("access.Engagement")
    ordinal = models.IntegerField()
    storage_key = models.UUIDField()
    state = models.CharField(max_length=32, db_default="preparing")
    sha256 = models.CharField(max_length=64, null=True)
    failure_code = models.CharField(max_length=80, null=True)
    removed_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_working_copy"


class IntegrityCheck(Record):
    """Append-only measurements preserve failures even after a successful retry."""
    receipt = reference(Receipt)
    job = reference("workflow.Job")
    engagement = reference("access.Engagement")
    checked_at = models.DateTimeField()
    copy_kind = models.CharField(max_length=32)
    object_ref = models.UUIDField()
    measured_sha256 = models.CharField(max_length=64, null=True)
    outcome = models.CharField(max_length=32)
    reason = models.TextField(null=True)

    class Meta:
        db_table = "k_integrity_check"
