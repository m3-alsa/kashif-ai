"""D01 Workflow. The initial migration adds DB01's immediate and composite FKs."""
from django.contrib.postgres.functions import RandomUUID
from django.db import models
from django.db.models.functions import Now


class Record(models.Model):
    """PostgreSQL assigns the identity and timestamps at insertion."""

    id = models.UUIDField(primary_key=True, db_default=RandomUUID(), editable=False)
    created_at = models.DateTimeField(db_default=Now(), editable=False)

    class Meta:
        abstract = True


class Versioned(Record):
    """Every update increments version exactly once, checked by k_version_step."""

    version = models.BigIntegerField(db_default=1)

    class Meta:
        abstract = True


def reference(model, *, null=False):
    """DB01 provides immediate constraints and explicit indexes in SQL."""
    return models.ForeignKey(model, on_delete=models.PROTECT, null=null,
                             db_constraint=False, db_index=False)


class Job(Versioned):
    """Single durable work identity. D03 and D04 will attach the four pending FKs."""

    engagement_id = models.UUIDField(null=True)
    operation_id = models.UUIDField(null=True)
    attempt_id = models.UUIDField(null=True)
    request_id = models.UUIDField(null=True)
    owner_type = models.CharField(max_length=48)
    owner_ref = models.UUIDField()
    queue = models.CharField(max_length=48)
    priority = models.IntegerField(db_default=2)
    available_at = models.DateTimeField(db_default=Now())
    state = models.CharField(max_length=32, db_default="queued")
    effect_key = models.UUIDField()
    lease_generation = models.BigIntegerField(db_default=0)
    worker_ref = models.UUIDField(null=True)
    lease_until = models.DateTimeField(null=True)
    last_seq = models.BigIntegerField(db_default=0)
    contract_version = models.IntegerField(db_default=1)

    class Meta:
        db_table = "k_job"


class JobLease(Versioned):
    """A historical grant for one generation, never reused after release."""

    job = reference(Job)
    generation = models.BigIntegerField()
    worker_ref = models.UUIDField()
    starts_at = models.DateTimeField()
    expires_at = models.DateTimeField()
    released_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_job_lease"


class Effect(Record):
    """Immutable receipt fenced by the active job and lease pair."""

    job = reference(Job)
    lease = reference(JobLease)
    owner_type = models.CharField(max_length=48)
    effect_key = models.UUIDField()
    result_ref = models.UUIDField()

    class Meta:
        db_table = "k_effect"


class JobEvent(Record):
    """Cursor order is local to the job, independent of delivery order."""

    job = reference(Job)
    sequence = models.BigIntegerField()
    category = models.CharField(max_length=64)
    occurred_at = models.DateTimeField()
    contract_version = models.IntegerField()
    data = models.JSONField()

    class Meta:
        db_table = "k_job_event"


class OutboxEvent(Versioned):
    """A dispatch intent committed in the same transaction as the work."""

    job = reference(Job, null=True)
    message_id = models.UUIDField()
    topic = models.CharField(max_length=96)
    event_ref = models.UUIDField()
    contract_version = models.IntegerField()
    available_at = models.DateTimeField()
    confirmed_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_outbox_event"


class PublishAttempt(Versioned):
    """Unknown survives a publisher crash before confirmation is recorded."""

    outbox = reference(OutboxEvent)
    sent_at = models.DateTimeField()
    confirmed_at = models.DateTimeField(null=True)
    outcome = models.CharField(max_length=32)

    class Meta:
        db_table = "k_publish_attempt"


class Task(Versioned):
    """One draft and one concurrency token for its complete ordered graph."""

    engagement = reference("access.Engagement")
    number = models.BigIntegerField()
    name = models.CharField(max_length=240)
    creator = reference("access.Account")
    policy = models.CharField(max_length=32, db_default="wait")
    state = models.CharField(max_length=32, db_default="draft")
    confirmation_id = models.UUIDField(null=True)
    confirmed_at = models.DateTimeField(null=True)
    summary = models.JSONField(null=True)

    class Meta:
        db_table = "k_task"


class Operation(Versioned):
    """Stable server identity, independent of the draft row key and display position."""

    task = reference(Task)
    engagement = reference("access.Engagement")
    position = models.IntegerField()
    source = models.CharField(max_length=80, null=True)
    profile_version = reference("evidence.ProfileVersion", null=True)
    overrides = models.JSONField(db_default={})
    effective_values = models.JSONField(null=True)
    state = models.CharField(max_length=32, db_default="draft")
    progress_done = models.BigIntegerField(null=True)
    progress_total = models.BigIntegerField(null=True)
    unit = models.CharField(max_length=32, null=True)
    reason = models.TextField(null=True)
    checkpoint = models.JSONField(null=True)

    class Meta:
        db_table = "k_operation"


class Dependency(Record):
    """Both endpoints must belong to this task, enforced by two composite keys."""

    task = reference(Task)
    consumer_operation = reference(Operation)
    provider_operation = models.ForeignKey(Operation, on_delete=models.PROTECT, related_name="+",
                                         db_constraint=False, db_index=False)
    required_output_role = models.CharField(max_length=80)

    class Meta:
        db_table = "k_dependency"


class WorkflowDecision(Record):
    """An intervention is independent of its later outcome at a safe point."""

    engagement = reference("access.Engagement")
    task = reference(Task)
    operation = reference(Operation, null=True)
    request = reference("access.RequestRecord")
    actor = reference("access.Account")
    authority = reference("access.DecisionContext")
    action = models.CharField(max_length=32)
    reason = models.TextField(null=True)
    expected_version = models.BigIntegerField()

    class Meta:
        db_table = "k_workflow_decision"


class Attempt(Versioned):
    """Only a fresh execution increments the number. Resumption preserves the attempt."""

    operation = reference(Operation)
    engagement = reference("access.Engagement")
    number = models.IntegerField()
    previous = reference("self", null=True)
    reason = models.TextField(null=True)
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)
    outcome = models.CharField(max_length=32, db_default="running")

    class Meta:
        db_table = "k_attempt"
