"""At-least-once dispatch. Never hold a database lock while waiting on RabbitMQ."""
from datetime import timedelta

from django.db import transaction

from .envelope import QUEUE, VERSION
from .jobs import now
from .models import OutboxEvent, PublishAttempt


@transaction.atomic(durable=True)
def reserve():
    """Persist the attempt first. A crash leaves an unknown outcome and a bounded hold."""
    stamp = now()
    row = (OutboxEvent.objects.select_for_update(skip_locked=True)
           .filter(topic=QUEUE, contract_version=VERSION, job__isnull=False,
                   available_at__lte=stamp, confirmed_at__isnull=True)
           .order_by("available_at", "pk").first())
    if not row:
        return None
    attempt = PublishAttempt.objects.create(outbox=row, sent_at=stamp, outcome="unknown")
    row.available_at = stamp + timedelta(seconds=5)
    row.version += 1
    row.save(update_fields=["available_at", "version"])
    return attempt


@transaction.atomic
def record(attempt, outcome):
    """A delayed failure cannot erase an already recorded confirmation."""
    row = OutboxEvent.objects.select_for_update().get(pk=attempt.outbox_id)
    current = PublishAttempt.objects.select_for_update().get(pk=attempt.pk)
    if current.outcome != "unknown":
        return
    stamp = now()
    current.version += 1
    current.outcome = outcome
    current.confirmed_at = stamp if outcome == "confirmed" else None
    current.save(update_fields=["version", "outcome", "confirmed_at"])
    if outcome == "confirmed" and row.confirmed_at is None:
        row.confirmed_at = stamp
        row.version += 1
        row.save(update_fields=["version", "confirmed_at"])
