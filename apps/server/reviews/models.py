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
