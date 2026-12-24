"""Remediation authority never confers access to an archived engagement."""
from django.db import models

from workflow.models import Record, Versioned, reference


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


class DueChange(Record):
    """Append-only revisions keep the baseline visible after reassignment."""

    cycle = reference(FollowupCycle)
    client = reference("access.Client")
    authority = reference("access.DecisionContext")
    previous_due = models.DateTimeField()
    revised_due = models.DateTimeField()
    revision = models.BigIntegerField()
    reason = models.TextField()

    class Meta:
        db_table = "k_due_change"


class RiskAcceptance(Versioned):
    """A bounded exception, independent from the remediation clock and verdict."""

    cycle = reference(FollowupCycle)
    client = reference("access.Client")
    finding = reference("findings.Finding")
    scope_key = models.CharField(max_length=96)
    requester = reference("access.Account")
    approver = models.ForeignKey("access.Account",related_name="+",on_delete=models.PROTECT,
                                 db_index=False,db_constraint=False,null=True)
    authority = reference("access.DecisionContext",null=True)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    state = models.CharField(max_length=32,db_default="pending")
    reason = models.TextField()
    proof_ref = models.UUIDField(null=True)
    decided_at = models.DateTimeField(null=True)
    decision_reason = models.TextField(null=True)
    revoked_at = models.DateTimeField(null=True)
    revoke_reason = models.TextField(null=True)

    class Meta:
        db_table = "k_risk_acceptance"


class Verification(Versioned):
    """A cited repair submission and a single review by an independent reviewer."""

    cycle = reference(FollowupCycle)
    client = reference("access.Client")
    finding = reference("findings.Finding")
    engagement = reference("access.Engagement")
    receipt = reference("evidence.Receipt")
    occurrence = reference("findings.Occurrence",null=True)
    submitted_by = reference("access.Account")
    reviewer = models.ForeignKey("access.Account",related_name="+",on_delete=models.PROTECT,
                                 db_index=False,db_constraint=False,null=True)
    authority = reference("access.DecisionContext",null=True)
    outcome = models.CharField(max_length=32,db_default="pending")
    comparison = models.JSONField()
    reason = models.TextField(null=True)
    decided_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_verification"


class ReturnDecision(Record):
    """A return links two cycles, never mutating the old one or its report."""

    client = reference("access.Client")
    finding = reference("findings.Finding")
    scope_key = models.CharField(max_length=96)
    closed_cycle = reference(FollowupCycle)
    new_occurrence = reference("findings.Occurrence")
    accepted = models.BooleanField()
    new_cycle = models.ForeignKey(FollowupCycle,related_name="+",on_delete=models.PROTECT,
                                  db_index=False,db_constraint=False,null=True)
    authority = reference("access.DecisionContext")
    reason = models.TextField()

    class Meta:
        db_table = "k_return_decision"
