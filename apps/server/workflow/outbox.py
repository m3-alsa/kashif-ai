"""At-least-once dispatch. Never hold a database lock while waiting on RabbitMQ."""
from datetime import timedelta

from django.db import transaction
from django.db.models import F, OuterRef, Subquery
from django.db.models.functions import Extract

from .envelope import QUEUE, VERSION
from .jobs import now
from .models import OutboxEvent, PublishAttempt


@transaction.atomic(durable=True)
def reserve(topic=QUEUE):
    """Persist the attempt first. A crash leaves an unknown outcome and a bounded hold."""
    stamp = now()
    ready = OutboxEvent.objects.select_for_update(skip_locked=True, of=("self",)).filter(
        topic=topic, contract_version=VERSION, job__isnull=False, available_at__lte=stamp, confirmed_at__isnull=True)
    if topic==QUEUE:
        row = ready.order_by("available_at","pk").first()
    else:
        # Give each engagement a turn. Within a turn, each minute of age offsets
        # one priority level, so new urgent items cannot starve older work forever.
        last = PublishAttempt.objects.filter(outbox__topic=topic,
            outbox__job__engagement_id=OuterRef("job__engagement_id")).order_by("-sent_at")
        rank = Extract("available_at","epoch") + F("job__priority") * 60
        row = ready.annotate(served=Subquery(last.values("sent_at")[:1])).order_by(
            F("served").asc(nulls_first=True),rank,"available_at","pk").first()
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
    # PostgreSQL's wall clock may step backwards between reserve and the
    # broker reply. Keep both confirmations causally ordered with this send.
    stamp = max(now(), current.sent_at)
    current.version += 1
    current.outcome = outcome
    current.confirmed_at = stamp if outcome == "confirmed" else None
    current.save(update_fields=["version", "outcome", "confirmed_at"])
    if outcome == "confirmed" and row.confirmed_at is None:
        row.confirmed_at = stamp
        row.version += 1
        row.save(update_fields=["version", "confirmed_at"])
