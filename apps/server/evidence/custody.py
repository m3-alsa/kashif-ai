"""Evidence owns files and measurements. The queue carries only stable identifiers."""
from uuid import uuid4

from django.conf import settings
from django.db import transaction
from django.db.models import Max

from access.mandates import bump, visible
from access.models import Account, RequestRecord
from access.services import lock_directory
from operations.records import audit
from workflow.jobs import now
from workflow.models import Job, JobEvent
from . import capacity
from .models import IntegrityCheck, Receipt, WorkingCopy
from .vault import CapacityError, Vault

COPY = "evidence.copy"
QUEUE = "evidence.local"


def vault():
    return Vault(settings.EVIDENCE_ROOT, settings.EVIDENCE_VAULT_QUOTA_BYTES,
                 settings.EVIDENCE_MIN_FREE_BYTES)


def event(job, state, code, **metadata):
    """Persist a checkpoint with its audit event before releasing the job lock."""
    stamp = now()
    bump(job, state=state, last_seq=job.last_seq + 1)
    JobEvent.objects.create(job=job, sequence=job.last_seq, category="state", occurred_at=stamp,
                            contract_version=1, data={"state": state, "reason_code": code, **metadata})
    audit(job, code, stamp)


def discrepancies():
    """Report counts only. An uncommitted deposit may still be in flight, so never delete."""
    store = vault()
    originals = set(Receipt.objects.values_list("storage_key", flat=True))
    copies = WorkingCopy.objects.exclude(state="removed")
    expected = set(copies.filter(state="ready").values_list("storage_key", flat=True))
    known = set(copies.values_list("storage_key", flat=True))
    files = set(store.keys("original"))
    working = set(store.keys("working"))
    return dict(missing_originals=len(originals - files), unlinked_originals=len(files - originals),
                missing_ready_copies=len(expected - working), unlinked_copies=len(working - known))


def start(row, action, record=None):
    return Job.objects.create(owner_type=action, owner_ref=row.pk, engagement_id=row.engagement_id,
                              request_id=record.pk if record else None, queue=QUEUE, effect_key=uuid4())


def measure(row, job, copy=None, failure=None):
    """Record exactly what was read. A failed check never returns content."""
    kind = "working" if copy else "original"
    obj = copy or row
    outcome, digest, data = (("error", None, None) if failure else
                             vault().inspect(kind, obj.storage_key, row.sha256))
    reason = failure or (None if outcome == "verified" else kind + "_" + outcome)
    IntegrityCheck.objects.create(receipt=row, job=job, engagement_id=row.engagement_id,
        checked_at=now(), copy_kind=kind, object_ref=obj.pk, measured_sha256=digest,
        outcome=outcome, reason=reason)
    return data


def check_original(row, action, record=None):
    job = start(row, action, record)
    data = measure(row, job)
    event(job, "done" if data else "failed", "original_verified" if data else "original_blocked")
    return data


def enqueue(row, record):
    storage_key = uuid4()
    capacity.reserve(record.actor_id, row.engagement_id, "working", storage_key, row.size_bytes)
    job = start(row, COPY, record)
    previous = WorkingCopy.objects.filter(receipt=row).aggregate(last=Max("ordinal"))
    WorkingCopy.objects.create(receipt=row, job=job, engagement_id=row.engagement_id,
                               ordinal=(previous["last"] or 0) + 1, storage_key=storage_key)
    event(job, "queued", "copy_requested")
    return job


@transaction.atomic
def prepare_next():
    """One bounded local job per cycle. Recover a write interrupted before database commit."""
    if not Job.objects.filter(owner_type=COPY, state="queued").exists():
        return
    lock_directory()
    job = Job.objects.select_for_update(skip_locked=True).filter(
        queue=QUEUE, owner_type=COPY, state="queued").order_by("created_at", "pk").first()
    if not job:
        return
    copy = WorkingCopy.objects.select_related("receipt").get(job=job, state="preparing")
    row = copy.receipt
    reservation = capacity.for_object("working", copy.storage_key)
    request = RequestRecord.objects.only("actor_id", "period_key").get(pk=job.request_id)
    actor = Account.objects.only("id", "role", "is_active").get(pk=request.actor_id)
    if not (actor.is_active and actor.role == "analyst" and
            visible(actor).filter(pk=row.engagement_id, period=request.period_key).exists()):
        failure = "assignment_ended"
    else:
        data = measure(row, job)
        failure = "original_blocked"
        if data:
            try:
                capacity.claim(reservation)
                store = vault()
                path = store.path("working", copy.storage_key)
                if path.exists():
                    # Only the exact reserved regular file may recover a process exit
                    # between fsync and the database commit.
                    if not path.is_file():
                        failure = "write_failed"
                else:
                    store.put("working", copy.storage_key, data)
            except CapacityError:
                failure = "capacity_unavailable"
            except OSError:
                failure = "write_failed"
            if failure not in ("write_failed", "capacity_unavailable"):
                capacity.stored(reservation)
                valid = measure(row, job, copy)
                bump(copy, state="ready" if valid else "quarantined",
                     sha256=row.sha256 if valid else None, failure_code=None if valid else "copy_blocked")
                event(job, "done" if valid else "failed", "copy_verified" if valid else "copy_blocked")
                return
    capacity.release(reservation)
    measure(row, job, copy, failure)
    bump(copy, state="failed", failure_code=failure)
    event(job, "failed", failure)
