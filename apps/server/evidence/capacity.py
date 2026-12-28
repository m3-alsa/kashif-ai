"""Transactional storage reservations shared by web and local worker processes."""
from pathlib import Path

from django.conf import settings
from django.db import connection
from django.db.models import Sum

from access.mandates import bump
from .models import StorageReservation
from .vault import CapacityError, MIN_ALLOCATION, Vault

LOCK = 41071
ACTIVE = ("reserved", "stored")
EVIDENCE_KINDS = ("original", "working")
VAULT_KINDS = (*EVIDENCE_KINDS, "report")


def store():
    return Vault(settings.EVIDENCE_ROOT, settings.EVIDENCE_VAULT_QUOTA_BYTES,
                 settings.EVIDENCE_MIN_FREE_BYTES)


def lock():
    """Serialize projections until the surrounding database transaction commits."""
    if not connection.in_atomic_block:
        raise RuntimeError("Storage reservations require an atomic transaction")
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [LOCK])


def total(rows):
    return rows.aggregate(value=Sum("size_bytes"))["value"] or 0


def check_shared_capacity(extra=0):
    rows = StorageReservation.objects.filter(state="reserved")
    pending_vault = total(rows.filter(kind__in=VAULT_KINDS))
    pending_all = total(rows)
    vault = store()
    if vault.used_bytes() + pending_vault + extra > settings.EVIDENCE_VAULT_QUOTA_BYTES:
        raise CapacityError("Vault quota would be crossed")
    vault.require_free(pending_all + extra)


def reserve(actor_id, engagement_id, kind, storage_key, size_bytes, *, materialized=False):
    """Reserve declared bytes before a path is created; active evidence also consumes owner budgets."""
    if kind not in (*VAULT_KINDS, "archive") or size_bytes <= 0 or (materialized and kind not in VAULT_KINDS):
        raise CapacityError("Invalid storage reservation")
    size_bytes = size_bytes if kind == "archive" else max(size_bytes, MIN_ALLOCATION)
    lock()
    if materialized and not store().path(kind, storage_key).is_file():
        raise CapacityError("Recovered storage object is unavailable")
    existing = StorageReservation.objects.select_for_update().filter(
        kind=kind, storage_key=storage_key
    ).first()
    if existing:
        expected = "stored" if materialized else "reserved"
        if (existing.state != expected or existing.actor_id != actor_id or
                existing.engagement_id != engagement_id or
                (kind != "archive" and existing.size_bytes != size_bytes)):
            raise CapacityError("Storage reservation conflicts with retained state")
        check_shared_capacity()
        if kind == "archive" and size_bytes > existing.size_bytes:
            difference = size_bytes - existing.size_bytes
            pending = total(StorageReservation.objects.filter(state="reserved"))
            store().require_free(pending + difference)
            existing = bump(existing, size_bytes=size_bytes)
        return existing
    if kind in EVIDENCE_KINDS:
        active = StorageReservation.objects.filter(state__in=ACTIVE, kind__in=EVIDENCE_KINDS)
        if total(active.filter(actor_id=actor_id)) + size_bytes > settings.EVIDENCE_ACTOR_QUOTA_BYTES:
            raise CapacityError("Actor evidence quota would be crossed")
        if total(active.filter(engagement_id=engagement_id)) + size_bytes > settings.EVIDENCE_ENGAGEMENT_QUOTA_BYTES:
            raise CapacityError("Engagement evidence quota would be crossed")
    check_shared_capacity(size_bytes if kind in VAULT_KINDS and not materialized else 0)
    if kind == "archive":
        # Archive bytes live beside the vault. They consume the same filesystem reserve,
        # but not the active-vault quota.
        store().require_free(total(StorageReservation.objects.filter(state="reserved")) + size_bytes)
    return StorageReservation.objects.create(
        actor_id=actor_id, engagement_id=engagement_id, kind=kind,
        storage_key=storage_key, size_bytes=size_bytes, state="stored" if materialized else "reserved",
    )


def claim(row):
    """Recheck current free space immediately before delayed work starts writing."""
    lock()
    row = StorageReservation.objects.select_for_update().get(pk=row.pk)
    if row.state != "reserved":
        raise CapacityError("Storage reservation is no longer active")
    check_shared_capacity()
    return row


def stored(row):
    row = StorageReservation.objects.select_for_update().get(pk=row.pk)
    if row.state == "stored":
        return row
    if row.state != "reserved":
        raise CapacityError("Storage reservation is no longer active")
    return bump(row, state="stored")


def release(row):
    row = StorageReservation.objects.select_for_update().get(pk=row.pk)
    return row if row.state == "released" else bump(row, state="released")


def for_object(kind, storage_key):
    return StorageReservation.objects.get(kind=kind, storage_key=storage_key)


class ArchiveBudget:
    """Cap streamed ciphertext at its projection and preserve free space on every block."""
    def __init__(self, reservation):
        self.reservation = reservation
        self.spent = 0
        self.disk = Vault(Path(settings.EVIDENCE_ROOT).parent,
                          min_free_bytes=settings.EVIDENCE_MIN_FREE_BYTES)

    def consume(self, size):
        if size < 0 or self.spent + size > self.reservation.size_bytes:
            raise CapacityError("Archive exceeded its reserved projection")
        self.disk.require_free(size)
        self.spent += size
