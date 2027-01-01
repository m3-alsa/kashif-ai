"""Reader identity, administrative availability and immutable publication history."""
from django.db import models

from workflow.models import Record, Versioned, reference


class ReaderProposal(Versioned):
    """A private mapping, not a reader. Assignment is the sole source of scope and authorship."""
    assignment = models.ForeignKey("access.Assignment",on_delete=models.PROTECT)
    source = models.CharField(max_length=80)
    settings = models.JSONField()
    state = models.CharField(max_length=16)
    reason = models.TextField(null=True)
    published = models.OneToOneField("ProfileVersion",null=True,on_delete=models.PROTECT)

    class Meta:
        db_table = "k_reader_proposal"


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


class StorageReservation(Versioned):
    """A durable allocation precedes every vault or archive write and survives queued work."""
    actor = reference("access.Account", null=True)
    engagement = reference("access.Engagement", null=True)
    kind = models.CharField(max_length=32)
    storage_key = models.UUIDField()
    # Vault objects include a minimum allocation charge so tiny files cannot exhaust inodes.
    size_bytes = models.BigIntegerField()
    state = models.CharField(max_length=32, db_default="reserved")

    class Meta:
        db_table = "k_storage_reservation"
        constraints = [
            models.UniqueConstraint(fields=["kind", "storage_key"], name="k_storage_reservation_uq1"),
            models.CheckConstraint(
                condition=models.Q(kind__in=["original", "working", "report", "archive"]),
                name="k_storage_reservation_ck2",
            ),
            models.CheckConstraint(condition=models.Q(size_bytes__gte=0), name="k_storage_reservation_ck3"),
            models.CheckConstraint(
                condition=models.Q(state__in=["reserved", "stored", "released"]),
                name="k_storage_reservation_ck4",
            ),
            models.CheckConstraint(
                condition=(models.Q(kind="archive", actor__isnull=True, engagement__isnull=True) |
                           (~models.Q(kind="archive") & models.Q(actor__isnull=False, engagement__isnull=False))),
                name="k_storage_reservation_ck5",
            ),
        ]
        indexes = [
            models.Index(fields=["actor", "state"], name="k_storage_reservation_ix1"),
            models.Index(fields=["engagement", "state"], name="k_storage_reservation_ix2"),
            models.Index(fields=["state"], name="k_storage_reservation_ix3"),
        ]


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


class Output(Versioned):
    """An attempt's source reference, never a second deposit of the input file."""
    attempt = reference("workflow.Attempt")
    engagement = reference("access.Engagement")
    role = models.CharField(max_length=80)
    ordinal = models.IntegerField(db_default=1)
    required = models.BooleanField(db_default=True)
    state = models.CharField(max_length=32, db_default="expected")
    receipt = reference(Receipt, null=True)
    reason = models.TextField(null=True)

    class Meta:
        db_table = "k_output"


class OperationInput(Record):
    """Only confirmation creates an immutable link between an operation and its receipt."""
    operation = reference("workflow.Operation")
    engagement = reference("access.Engagement")
    receipt = reference(Receipt)
    role = models.CharField(max_length=80)
    accepted_output = reference(Output, null=True)
    accepted_attempt = reference("workflow.Attempt", null=True)
    accepted_at = models.DateTimeField()

    class Meta:
        db_table = "k_operation_input"


class ReadingContext(Versioned):
    """A selection belongs to one import or operation input, never to a whole batch."""
    receipt = reference(Receipt)
    engagement = reference("access.Engagement")
    input_id = models.UUIDField(null=True)
    import_ref = models.UUIDField(null=True)
    current_reading = reference("Reading", null=True)

    class Meta:
        db_table = "k_reading_context"


class Reading(Versioned):
    """One execution of a pinned profile. Terminal results are immutable."""
    context = reference(ReadingContext)
    receipt = reference(Receipt)
    engagement = reference("access.Engagement")
    batch = reference(Batch)
    job = reference("workflow.Job")
    input_id = models.UUIDField(null=True)
    operation = reference("workflow.Operation", null=True)
    independent_reason = models.TextField(null=True)
    source = models.CharField(max_length=80)
    profile_version = reference(ProfileVersion)
    reader_release = models.CharField(max_length=80)
    state = models.CharField(max_length=32, db_default="running")
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)
    counts = models.JSONField(null=True)

    class Meta:
        db_table = "k_reading"


class ApplicationDecision(Record):
    """Append-only selection paired with a context revision at commit time."""
    context = reference(ReadingContext)
    revision = models.BigIntegerField()
    previous = reference(Reading, null=True)
    selected = models.ForeignKey(Reading, on_delete=models.PROTECT, db_constraint=False,
                                 db_index=False, related_name="selections")
    engagement = reference("access.Engagement")
    authority = reference("access.DecisionContext")
    reason = models.TextField()
    decided_at = models.DateTimeField()

    class Meta:
        db_table = "k_application_decision"


class Observation(Record):
    """A record and per-field locators inside the original receipt."""
    reading = reference(Reading)
    engagement = reference("access.Engagement")
    batch = reference(Batch)
    ordinal = models.BigIntegerField()
    kind = models.CharField(max_length=48)
    locator = models.JSONField()
    raw_value = models.JSONField()
    normalized = models.JSONField()
    observed_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_observation"


class ReadingIssue(Record):
    """Redacted diagnostics explain gaps without echoing raw customer data."""
    reading = reference(Reading)
    code = models.CharField(max_length=64)
    locator = models.JSONField()
    impact = models.CharField(max_length=32)
    detail = models.TextField()

    class Meta:
        db_table = "k_reading_issue"


class ImportGrant(Record):
    """Only the web role can issue a capability. Scope cannot be edited after issuance."""
    batch = models.ForeignKey(Batch, on_delete=models.PROTECT)
    assignment = models.ForeignKey("access.Assignment", on_delete=models.PROTECT)
    scope_version = models.ForeignKey("access.ScopeVersion", on_delete=models.PROTECT)
    issuer = models.ForeignKey("access.Account", on_delete=models.PROTECT)
    format = models.CharField(max_length=16)
    token_digest = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    last_used_at = models.DateTimeField(null=True)
    revoked_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_import_grant"
        constraints = [
            models.CheckConstraint(condition=models.Q(format__in=["nmap-xml", "nuclei-jsonl"]),
                                   name="k_import_grant_format"),
            models.CheckConstraint(condition=models.Q(expires_at__gt=models.F("created_at")),
                                   name="k_import_grant_expiry"),
        ]
