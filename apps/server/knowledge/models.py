"""Versioned glossary shared across engagements. DB01 adds composite FKs and sealing triggers."""
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower, Trim
from django.db.models.lookups import GreaterThan

from workflow.models import Record, Versioned, reference


class DictionaryVersion(Versioned):
    """Revision is the stable edition number. Version changes on each draft mutation."""

    class State(models.TextChoices):
        DRAFT = "draft"
        PUBLISHED = "published"
        RETIRED = "retired"

    revision = models.IntegerField()
    state = models.CharField(max_length=32, choices=State, db_default="draft")
    author = reference("access.Account")
    published_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_dictionary_version"
        constraints = [
            models.UniqueConstraint(fields=["revision"], name="k_dictionary_version_uq1"),
            models.UniqueConstraint(fields=["state"], condition=Q(state__in=["draft", "published"]),
                                    name="k_dictionary_version_ux1"),
            models.CheckConstraint(condition=Q(version__gt=0), name="k_dictionary_version_ck1"),
            models.CheckConstraint(condition=Q(state__in=["draft", "published", "retired"]),
                                   name="k_dictionary_version_ck2"),
            models.CheckConstraint(condition=Q(revision__gt=0), name="k_dictionary_version_ck3"),
            models.CheckConstraint(condition=Q(state="draft", published_at__isnull=True) |
                                   (~Q(state="draft") & Q(published_at__isnull=False)),
                                   name="k_dictionary_version_ck4"),
        ]
        indexes = [models.Index(fields=["author"], name="k_dictionary_version_ix2")]


class DictionaryEntry(Versioned):
    """A term or alias. Aliases never reference another category or edition."""

    dictionary_version = reference(DictionaryVersion)
    category = models.CharField(max_length=64)
    normalized_key = models.CharField(max_length=180)
    label = models.CharField(max_length=200)
    definition = models.TextField()
    alias_of = reference("self", null=True)

    class Meta:
        db_table = "k_dictionary_entry"
        constraints = [
            models.UniqueConstraint(fields=["dictionary_version", "category", "normalized_key"],
                                    name="k_dictionary_entry_uq1"),
            models.UniqueConstraint(fields=["id", "dictionary_version", "category"],
                                    name="k_dictionary_entry_uq2"),
            models.CheckConstraint(condition=Q(version__gt=0), name="k_dictionary_entry_ck1"),
            *[models.CheckConstraint(condition=GreaterThan(Trim(field), models.Value("")),
                                     name=f"k_dictionary_entry_ck{index}")
              for index, field in enumerate(("category", "normalized_key", "label", "definition"), 2)],
            models.CheckConstraint(condition=~Q(alias_of=F("id")), name="k_dictionary_entry_ck6"),
            models.CheckConstraint(condition=Q(normalized_key=Lower(Trim("normalized_key"))),
                                   name="k_dictionary_entry_ck7"),
        ]
        indexes = [models.Index(fields=["alias_of"], name="k_dictionary_entry_ix1")]


class DictionaryProposal(Versioned):
    """A suggestion never changes a published term or the edition pinned to a case."""

    proposer = reference("access.Account")
    category = models.CharField(max_length=64)
    label = models.CharField(max_length=200)
    description = models.TextField()
    state = models.CharField(max_length=32, db_default="pending")
    entry = reference(DictionaryEntry, null=True)
    reviewer = models.ForeignKey("access.Account", null=True, on_delete=models.PROTECT,
        db_index=False, db_constraint=False, related_name="reviewed_proposals")
    reason = models.TextField(null=True)
    decided_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_dictionary_proposal"


class KnowledgeBatch(Versioned):
    """Reviewable import with immutable row evidence and explicit approval."""

    source = models.CharField(max_length=96)
    sha256 = models.CharField(max_length=64)
    source_release = models.CharField(max_length=64)
    imported_by = reference("access.Account")
    state = models.CharField(max_length=32, db_default="preview")
    total = models.BigIntegerField()
    additions = models.BigIntegerField()
    updates = models.BigIntegerField()
    duplicates = models.BigIntegerField()
    rejected = models.BigIntegerField()
    applied_at = models.DateTimeField(null=True)
    applied_by = models.ForeignKey("access.Account", null=True, on_delete=models.PROTECT,
        db_index=False, db_constraint=False, related_name="applied_batches")
    metadata = models.JSONField(default=dict)

    class Meta:
        db_table = "k_knowledge_batch"


class KnowledgeRow(Record):
    """Pin the prior revision as well as the values used during comparison."""

    batch = reference(KnowledgeBatch)
    ordinal = models.BigIntegerField()
    external_key = models.CharField(max_length=160, null=True)
    disposition = models.CharField(max_length=32)
    diff = models.JSONField()
    reason = models.TextField(null=True)

    class Meta:
        db_table = "k_knowledge_row"


class ReferenceRevision(Record):
    """Reversal appends a restore or withdrawal, preserving prior citations."""

    batch = reference(KnowledgeBatch)
    source = models.CharField(max_length=96)
    external_key = models.CharField(max_length=160)
    revision = models.IntegerField()
    previous = reference("self", null=True)
    action = models.CharField(max_length=32)
    data = models.JSONField()
    published_at = models.DateTimeField()

    class Meta:
        db_table = "k_reference_revision"


class Enrichment(Record):
    """Record exactly which reference was used for a finding and why."""

    finding = reference("findings.Finding")
    revision = reference(ReferenceRevision)
    authority = reference("access.DecisionContext")
    client = reference("access.Client")
    policy_release = models.CharField(max_length=64)
    explanation = models.TextField()
    inputs = models.JSONField()
    prior_version = models.BigIntegerField()

    class Meta:
        db_table = "k_enrichment"


class DeadlinePolicy(Record):
    """Each client has a separate ordered history of approved deadlines."""

    client = reference("access.Client")
    revision = models.IntegerField()
    rules = models.JSONField()
    calendar = models.JSONField()
    zone = models.CharField(max_length=64)
    effective_at = models.DateTimeField()
    approved_by = reference("access.Account")

    class Meta:
        db_table = "k_deadline_policy"
