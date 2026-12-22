"""Synthetic D01 workload. All durable state changes serialize on the job row."""
from datetime import timedelta
from uuid import uuid4

from django.db import connection, transaction
from django.db.models import Exists, OuterRef, Q

from operations.records import audit
from .envelope import QUEUE, VERSION
from .models import Effect, Job, JobEvent, JobLease, OutboxEvent

OWNER = "foundation.synthetic"
LEASE = timedelta(seconds=30)


class StaleLease(Exception):
    """The caller no longer owns this generation."""


def now():
    """Sample the database clock after acquiring locks, not transaction start time."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT clock_timestamp()")
        return cursor.fetchone()[0]


def _event(job, category, stamp, worker=None):
    """Advance the durable cursor alongside the state and its audit record."""
    job.version += 1
    job.last_seq += 1
    job.save(update_fields=["version", "last_seq", "state", "lease_generation",
                            "worker_ref", "lease_until"])
    event = JobEvent.objects.create(
        job=job, sequence=job.last_seq, category="state", occurred_at=stamp,
        contract_version=VERSION, data={"state": job.state, "reason_code": category},
    )
    audit(job, category, stamp, worker)
    return event


def _dispatch(job, event, stamp):
    OutboxEvent.objects.create(job=job, topic=QUEUE, message_id=uuid4(), event_ref=event.pk,
                               contract_version=VERSION, available_at=stamp)


@transaction.atomic
def submit(key):
    """Repeated submission of the same synthetic work preserves its identity."""
    job, created = Job.objects.get_or_create(
        owner_type=OWNER, effect_key=key, defaults={"queue": QUEUE, "owner_ref": key},
    )
    if created:
        stamp = now()
        _dispatch(job, _event(job, "queued", stamp), stamp)
    return job.pk


@transaction.atomic
def claim(job_id, message_id, worker, duration=LEASE):
    """Check the outbox association and fence any expired generation before takeover."""
    job = Job.objects.select_for_update().filter(
        pk=job_id, queue=QUEUE, owner_type=OWNER, contract_version=VERSION,
    ).first()
    if not job or not OutboxEvent.objects.filter(
        job=job, topic=QUEUE, message_id=message_id, contract_version=VERSION,
    ).exists():
        return "invalid", None
    if job.state == "done":
        receipt = Effect.objects.get(job=job)
        return "duplicate", receipt.result_ref
    stamp = now()
    if job.state == "leased":
        if job.lease_until > stamp:
            return "busy", None
        previous = JobLease.objects.select_for_update().get(job=job, generation=job.lease_generation)
        _release(previous, stamp)
        job.state = "queued"
        job.worker_ref = job.lease_until = None
        _event(job, "expired", stamp, previous.worker_ref)
    if job.state != "queued" or job.available_at > stamp:
        return "invalid", None
    job.state = "leased"
    job.lease_generation += 1
    job.worker_ref = worker
    job.lease_until = stamp + duration
    lease = JobLease.objects.create(job=job, worker_ref=worker, generation=job.lease_generation,
                                    starts_at=stamp, expires_at=job.lease_until)
    _event(job, "leased", stamp, worker)
    return "leased", lease


def _release(lease, stamp):
    lease.version += 1
    lease.released_at = stamp
    lease.save(update_fields=["released_at", "version"])


def _lock(grant):
    """Always lock job then lease. A reclaimed job invalidates every old handle."""
    job = Job.objects.select_for_update().get(pk=grant.job_id)
    lease = JobLease.objects.select_for_update().get(pk=grant.pk, job=job)
    stamp = now()
    if (job.state != "leased" or job.worker_ref != grant.worker_ref
            or lease.worker_ref != grant.worker_ref or lease.generation != job.lease_generation
            or lease.released_at or min(job.lease_until, lease.expires_at) <= stamp):
        raise StaleLease
    return job, lease, stamp


@transaction.atomic
def renew(grant):
    """Extend a still-live generation without shortening an existing deadline."""
    job, lease, stamp = _lock(grant)
    lease.expires_at = job.lease_until = max(job.lease_until, stamp + LEASE)
    lease.version += 1
    lease.save(update_fields=["version", "expires_at"])
    job.version += 1
    job.save(update_fields=["version", "lease_until"])


@transaction.atomic(durable=True)
def finish(grant):
    """Commit the single synthetic receipt and final state before delivery acknowledgement."""
    job, lease, stamp = _lock(grant)
    effect = Effect.objects.create(job=job, lease=lease, owner_type=job.owner_type,
                                   effect_key=job.effect_key, result_ref=uuid4())
    _release(lease, stamp)
    job.state = "done"
    job.worker_ref = job.lease_until = None
    _event(job, "done", stamp, grant.worker_ref)
    return effect.result_ref


@transaction.atomic
def reconcile():
    """Restore a missing dispatch after broker loss. Throttle repeats by last confirmation."""
    stamp = now()
    recent = OutboxEvent.objects.filter(job_id=OuterRef("pk"), topic=QUEUE).filter(
        Q(confirmed_at__isnull=True) | Q(confirmed_at__gt=stamp - LEASE))
    job = (Job.objects.select_for_update(skip_locked=True)
           .filter(~Exists(recent), owner_type=OWNER, queue=QUEUE, contract_version=VERSION)
           .filter(Q(state="queued", available_at__lte=stamp) | Q(state="leased", lease_until__lte=stamp))
           .order_by("available_at", "pk").first())
    if not job:
        return False
    event = JobEvent.objects.get(job=job, sequence=job.last_seq)
    _dispatch(job, event, stamp)
    return True
