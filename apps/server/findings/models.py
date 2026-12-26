"""DB01 S04 and S33. Composite foreign keys and history guards live in the migration."""
from django.db import models

from workflow.models import Record, Versioned, reference


class Asset(Versioned):
    """A client identity. Display labels alone never establish equivalence."""
    client = reference("access.Client")
    identity_key = models.CharField(max_length=192)
    kind = models.CharField(max_length=48)
    display_name = models.CharField(max_length=240)
    criticality = models.IntegerField(null=True)
    criticality_basis = models.TextField(null=True)
    first_seen = models.DateTimeField(null=True)
    last_seen = models.DateTimeField(null=True)
    retired_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_asset"


class Service(Versioned):
    """Endpoint identity is independent of its reported software or name."""
    asset = reference(Asset)
    transport = models.CharField(max_length=24)
    port = models.IntegerField()
    endpoint = models.CharField(max_length=255)
    name = models.CharField(max_length=128, null=True)
    product = models.CharField(max_length=180, null=True)
    release = models.CharField(max_length=96, null=True)

    class Meta:
        db_table = "k_service"


class AssetSource(Record):
    """An immutable field citation. A replaced reading retains its original citations."""
    client = reference("access.Client")
    engagement = reference("access.Engagement")
    observation = reference("evidence.Observation")
    asset = reference(Asset)
    service = reference(Service, null=True)
    field = models.CharField(max_length=80)
    value = models.TextField()
    locator = models.JSONField()

    class Meta:
        db_table = "k_asset_source"


class AssetRelation(Versioned):
    client = reference("access.Client")
    from_asset = models.ForeignKey(Asset, models.PROTECT, related_name="outgoing",
                                   db_index=False, db_constraint=False)
    to_asset = models.ForeignKey(Asset, models.PROTECT, related_name="incoming",
                                 db_index=False, db_constraint=False)
    kind = models.CharField(max_length=64)
    state = models.CharField(max_length=32)

    class Meta:
        db_table = "k_asset_relation"


class RelationSource(Record):
    client = reference("access.Client")
    engagement = reference("access.Engagement")
    relation = reference(AssetRelation)
    observation = reference("evidence.Observation")
    locator = models.JSONField()

    class Meta:
        db_table = "k_relation_source"


class Finding(Versioned):
    """A scoped candidate. Only a later human decision can confirm it."""
    client = reference("access.Client")
    asset = reference(Asset)
    service = reference(Service, null=True)
    definition_key = models.CharField(max_length=160)
    location_key = models.CharField(max_length=240)
    title = models.CharField(max_length=320)
    severity = models.CharField(max_length=32, db_default="unknown")
    verdict = models.CharField(max_length=32, db_default="pending")
    priority = models.IntegerField(null=True)
    archived_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_finding"


class Occurrence(Record):
    """One immutable appearance per finding and evidence batch."""
    client = reference("access.Client")
    engagement = reference("access.Engagement")
    finding = reference(Finding)
    batch = reference("evidence.Batch")
    observed_at = models.DateTimeField(null=True)
    source_key = models.CharField(max_length=192, null=True)
    rule_release = models.CharField(max_length=48)
    basis = models.JSONField()

    class Meta:
        db_table = "k_occurrence"


class FieldSource(Record):
    engagement = reference("access.Engagement")
    batch = reference("evidence.Batch")
    occurrence = reference(Occurrence)
    observation = reference("evidence.Observation")
    field = models.CharField(max_length=96)
    locator = models.JSONField()
    transformation = models.CharField(max_length=96)
    rule_release = models.CharField(max_length=48)

    class Meta:
        db_table = "k_field_source"


class BatchComparison(Record):
    """Capture the two immutable sets of supporting readings and the limits of comparison."""
    client = reference("access.Client")
    baseline = models.ForeignKey("evidence.Batch", models.PROTECT, related_name="as_baseline",
                                 db_constraint=False, db_index=False)
    candidate = reference("evidence.Batch")
    authority = reference("access.DecisionContext")
    coverage = models.CharField(max_length=32)
    rationale = models.TextField()
    scope = models.JSONField()

    class Meta:
        db_table = "k_batch_comparison"


class FindingDecision(Record):
    """Append-only judgement, pinned to an occurrence and the actor's assignment."""
    finding = reference(Finding)
    client = reference("access.Client")
    occurrence = reference(Occurrence)
    authority = reference("access.DecisionContext")
    revision = models.BigIntegerField()
    reason = models.TextField()
    before_values = models.JSONField()
    after_values = models.JSONField()

    class Meta:
        db_table = "k_finding_decision"


class MatchDecision(Record):
    """Immutable link event. Original observations and occurrences are never moved."""
    client = reference("access.Client")
    left_finding = models.ForeignKey(Finding, models.PROTECT, related_name="left_matches",
                                     db_index=False, db_constraint=False)
    right_finding = reference(Finding)
    action = models.CharField(max_length=32)
    previous = reference("self", null=True)
    actor_context = reference("access.DecisionContext")
    reason = models.TextField()
    rule_release = models.CharField(max_length=64)
    before_values = models.JSONField()
    after_values = models.JSONField()

    class Meta:
        db_table = "k_match_decision"
