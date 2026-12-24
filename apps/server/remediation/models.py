"""Remediation authority never confers access to an archived engagement."""
from django.db import models

from workflow.models import Versioned, reference


class FollowupCycle(Versioned):
    """A single founding appearance and an immutable original deadline."""

    client = reference("access.Client")
    finding = reference("findings.Finding")
    scope_key = models.CharField(max_length=96)
    founding_occurrence = reference("findings.Occurrence")
    number = models.IntegerField()
    policy = reference("knowledge.DeadlinePolicy",null=True)
    manual_reason = models.TextField(null=True)
    starts_at = models.DateTimeField()
    original_due = models.DateTimeField()
    current_due = models.DateTimeField()
    state = models.CharField(max_length=32,db_default="open")
    closed_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_followup_cycle"


class FollowupAssignment(Versioned):
    """Role changes end a period and create a separate, non-overlapping one."""

    cycle = reference(FollowupCycle)
    client = reference("access.Client")
    account = reference("access.Account")
    role = models.CharField(max_length=32)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField(null=True)
    permissions = models.JSONField()
    assigned_by = models.ForeignKey("access.Account",related_name="+",on_delete=models.PROTECT,
                                   db_index=False,db_constraint=False)
    reason = models.TextField()

    class Meta:
        db_table = "k_followup_assignment"
