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
