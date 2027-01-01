"""Analyst drafts are editable. Submitted documents are append-only, including their sources."""
from django.db import models

from workflow.models import Record, Versioned, reference


class WorkingDraft(Versioned):
    """The saved assignment in body prevents a prior analyst's text leaking on handoff."""

    engagement = reference("access.Engagement")
    editor = reference("access.Account")
    body = models.JSONField()
    updated_at = models.DateTimeField()

    class Meta:
        db_table = "k_working_draft"


class DraftVersion(Record):
    """A submitted version always has exactly one snapshot at transaction commit."""

    engagement = reference("access.Engagement")
    number = models.IntegerField()
    submitted_by = reference("access.Account")
    authority = reference("access.DecisionContext")
    submitted_at = models.DateTimeField()
    previous = reference("self", null=True)
    summary = models.JSONField()

    class Meta:
        db_table = "k_draft_version"


class Snapshot(Record):
    """The digest covers the ordered evidence items as well as the report header."""

    draft = reference(DraftVersion)
    engagement = reference("access.Engagement")
    contract_version = models.IntegerField()
    sha256 = models.CharField(max_length=64)
    frozen = models.JSONField()

    class Meta:
        db_table = "k_snapshot"


class SnapshotItem(Record):
    """An occurrence at submission, never a live projection from the findings registry."""

    snapshot = reference(Snapshot)
    engagement = reference("access.Engagement")
    occurrence = reference("findings.Occurrence")
    ordinal = models.IntegerField()
    values_copy = models.JSONField()
    sources = models.JSONField()

    class Meta:
        db_table = "k_snapshot_item"


class ReviewDecision(Record):
    """One immutable reviewer decision per submitted draft and its exact snapshot."""

    draft = reference(DraftVersion)
    engagement = reference("access.Engagement")
    snapshot = reference(Snapshot)
    reviewer = reference("access.Account")
    authority = reference("access.DecisionContext")
    accepted = models.BooleanField()
    reason = models.TextField(null=True)
    decided_at = models.DateTimeField()

    class Meta:
        db_table = "k_review_decision"


class ReviewNote(Record):
    """A note can only address one item of a returned submission."""

    decision = reference(ReviewDecision)
    accepted = models.BooleanField(db_default=False)
    snapshot = reference(Snapshot)
    item = reference(SnapshotItem)
    body = models.TextField()

    class Meta:
        db_table = "k_review_note"


class Report(Versioned):
    """A report starts from the accepted snapshot, independently of later findings."""

    decision = reference(ReviewDecision)
    accepted = models.BooleanField(db_default=True)
    engagement = reference("access.Engagement")
    editor = reference("access.Account")
    reference = models.CharField(max_length=80)
    working_text = models.JSONField(null=True)
    updated_at = models.DateTimeField()

    class Meta:
        db_table = "k_report"


class Recommendation(Versioned):
    """Manual recommendations refer to one item of an accepted snapshot."""

    decision = reference(ReviewDecision)
    accepted = models.BooleanField(db_default=True)
    engagement = reference("access.Engagement")
    snapshot = reference(Snapshot)
    item = reference(SnapshotItem)
    author = reference("access.Account")
    body = models.TextField()
    provenance = models.CharField(max_length=32)

    class Meta:
        db_table = "k_recommendation"


class ReportTemplate(Versioned):
    """Append-only organization outline. Each version receives a separate immutable ID."""
    family = models.CharField(max_length=160)
    name = models.CharField(max_length=80)
    author = models.ForeignKey("access.Account",on_delete=models.PROTECT)
    layout = models.JSONField()

    class Meta:
        db_table = "k_report_template"
        constraints = [models.UniqueConstraint(fields=["family","version"],name="k_report_template_uq1")]


class ReportVersion(Versioned):
    """The file and publication body remain accessible only on the current edition."""

    report = reference(Report)
    engagement = reference("access.Engagement")
    decision = reference(ReviewDecision)
    revision = models.IntegerField()
    template_release = models.CharField(max_length=64)
    body = models.JSONField(null=True)
    storage_key = models.UUIDField(null=True)
    sha256 = models.CharField(max_length=64)
    issued_by = reference("access.Account")
    authority = reference("access.DecisionContext")
    issued_at = models.DateTimeField()
    replaced_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_report_version"


class ReportReview(Record):
    """Internal comments and decisions are separate from publication data."""

    report = models.ForeignKey(Report,on_delete=models.PROTECT)
    author = models.ForeignKey("access.Account",on_delete=models.PROTECT)
    report_version = models.PositiveBigIntegerField()
    action = models.CharField(max_length=16)
    section_id = models.CharField(max_length=64)
    parent = models.OneToOneField("self",null=True,on_delete=models.PROTECT)
    body = models.CharField(max_length=2000)

    class Meta:
        db_table = "k_report_review"


class ReportChange(Record):
    """Only non-content change classifications survive replacement."""

    edition = models.OneToOneField(ReportVersion,on_delete=models.PROTECT)
    changes = models.JSONField()

    class Meta:
        db_table = "k_report_change"


class SuggestionRequest(Versioned):
    """One successful response per accepted decision, pinned to the requesting mandate."""

    decision = reference(ReviewDecision)
    accepted = models.BooleanField(db_default=True)
    engagement = reference("access.Engagement")
    snapshot = reference(Snapshot)
    authority = reference("access.DecisionContext")
    job = reference("workflow.Job")
    model_release = models.CharField(max_length=128)
    context_digest = models.CharField(max_length=64)
    state = models.CharField(max_length=32,db_default="queued")
    ended_at = models.DateTimeField(null=True)
    reason = models.TextField(null=True)

    class Meta:
        db_table = "k_suggestion_request"


class SuggestionItem(Versioned):
    """An explicitly selected snapshot item and its independent human decision."""

    request = reference(SuggestionRequest)
    snapshot = reference(Snapshot)
    item = reference(SnapshotItem)
    proposal = models.TextField(null=True)
    choice = models.CharField(max_length=32,db_default="pending")
    reviewer = reference("access.Account",null=True)
    decided_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_suggestion_item"


class ReportPdf(Record):
    """One printable copy per edition. Retain its digest after replacement."""

    edition = models.OneToOneField(ReportVersion,on_delete=models.PROTECT)
    sha256 = models.CharField(max_length=64)
    content = models.BinaryField(null=True)

    class Meta:
        db_table = "k_report_pdf"
        constraints = [models.UniqueConstraint(fields=("edition","sha256"),name="k_report_pdf_digest")]


class Delivery(Record):
    """Receipt of a specific edition, permanently bound to its grant and recipient."""

    client = reference("access.Client")
    engagement = reference("access.Engagement")
    report_version = reference(ReportVersion)
    sha256 = models.CharField(max_length=64)
    pdf_sha256 = models.CharField(max_length=64,null=True)
    authority = reference("access.DecisionContext")
    authorization = reference("access.Authorization")
    recipient_ref = models.CharField(max_length=180)
    purpose = models.CharField(max_length=32,db_default="delivery")
    request = reference("access.RequestRecord")
    requested_at = models.DateTimeField()
    available_at = models.DateTimeField()
    received_at = models.DateTimeField()
    receipt_ref = models.CharField(max_length=160)

    class Meta:
        db_table = "k_delivery"


class ReportCorrection(Versioned):
    """Only a pending request can retain a draft separate from the published text."""

    report = reference(Report)
    previous = reference(ReportVersion)
    replacement = models.ForeignKey(ReportVersion,related_name="+",on_delete=models.PROTECT,
                                    db_index=False,db_constraint=False,null=True)
    requested_by = reference("access.Account")
    reason = models.TextField()
    state = models.CharField(max_length=32,db_default="pending")
    completed_at = models.DateTimeField(null=True)
    draft = models.JSONField(null=True)
    cancellation_reason = models.TextField(null=True)

    class Meta:
        db_table = "k_report_correction"


class McpGrant(Record):
    """A probe sees synthetic counts until a manager authorizes its tested host."""
    assignment = models.ForeignKey("access.Assignment", on_delete=models.PROTECT)
    scope_version = models.ForeignKey("access.ScopeVersion", on_delete=models.PROTECT)
    issuer = models.ForeignKey("access.Account", on_delete=models.PROTECT)
    token_digest = models.CharField(max_length=64, unique=True)
    resources = models.JSONField()
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True)
    last_used_at = models.DateTimeField(null=True)
    host = models.CharField(max_length=16, null=True)
    host_version = models.CharField(max_length=32, null=True)
    protocol = models.CharField(max_length=10, null=True)
    read_tested = models.BooleanField(default=False)
    cancel_tested = models.BooleanField(default=False)
    pending_id = models.UUIDField(null=True)
    pending_resource = models.CharField(max_length=12, null=True)
    pending_until = models.DateTimeField(null=True)
    model_version = models.BigIntegerField(null=True)
    snapshot = models.JSONField(null=True)

    class Meta:
        db_table = "k_mcp_grant"
        constraints = [
            models.CheckConstraint(condition=models.Q(expires_at__gt=models.F("created_at")),
                                   name="k_mcp_grant_expiry"),
            models.CheckConstraint(condition=models.Q(resources__in=[["outcome"], ["findings"], ["outcome","findings"]]),
                                   name="k_mcp_grant_resources"),
        ]
