"""D03.3 access records. Migration 0003 installs DB01 composite keys and temporal guards."""
from django.db import models

from workflow.models import Record, Versioned, reference


class Client(Versioned):
    """A stable client reference disambiguates identical display names."""
    reference = models.CharField(max_length=48)
    name = models.CharField(max_length=240)
    active = models.BooleanField(db_default=True)

    class Meta:
        db_table = "k_client"


class Authorization(Versioned):
    """Contract revisions are independent records. Revocation is final."""
    client = reference(Client)
    contract_ref = models.CharField(max_length=128)
    revision = models.IntegerField()
    grantor = models.CharField(max_length=180)
    purpose = models.CharField(max_length=32)
    scope = models.JSONField()
    recipient_ref = models.CharField(max_length=180, null=True)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True)
    revoke_reason = models.TextField(null=True)
    recorded_by = reference("access.Account")

    class Meta:
        db_table = "k_authorization"


class Engagement(Versioned):
    """A draft has its own identity before an immutable scope can reference it."""
    client = reference(Client)
    name = models.CharField(max_length=240)
    reference = models.CharField(max_length=48)
    status = models.CharField(max_length=32, db_default="draft")
    starts_at = models.DateTimeField(null=True)
    ends_at = models.DateTimeField(null=True)
    dictionary_version = models.ForeignKey("knowledge.DictionaryVersion", on_delete=models.PROTECT,
                                           db_constraint=False, db_index=False, null=True)
    scope_version = models.ForeignKey("ScopeVersion", related_name="+", on_delete=models.PROTECT,
                                      db_constraint=False, db_index=False, null=True)
    created_by = models.ForeignKey("access.Account", on_delete=models.PROTECT,
                                   db_constraint=False, db_index=False)
    closed_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_engagement"


class ScopeVersion(Record):
    """Append-only snapshot of limits and exclusions for one grant revision."""
    client = reference(Client)
    engagement = reference(Engagement)
    authorization = reference(Authorization)
    revision = models.IntegerField()
    limits = models.JSONField()
    exclusions = models.JSONField()
    # Store ScopeTarget values on the guarded row. A separate child collection
    # could still accept new inserts after the version had been pinned.
    targets = models.JSONField(default=list, db_default=[])
    effective_at = models.DateTimeField()
    created_by = reference("access.Account")

    class Meta:
        db_table = "k_scope_version"


class Assignment(Versioned):
    """A new interval always receives a fresh ID, including returns to the same person."""
    engagement = reference(Engagement)
    account = reference("access.Account")
    role = models.CharField(max_length=32)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField(null=True)
    reason = models.TextField()
    assigned_by = models.ForeignKey("access.Account", related_name="+", on_delete=models.PROTECT,
                                    db_constraint=False, db_index=False)

    class Meta:
        db_table = "k_assignment"
