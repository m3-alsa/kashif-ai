"""Isolated maintenance runner. No user paths, Docker arguments or SQL are accepted by the web app."""
from datetime import datetime
import os
import re
import subprocess
from time import sleep
from uuid import UUID, uuid4

from django.core.management.base import BaseCommand
from django.db import connection, transaction
from django.utils.timezone import now

from access.mandates import bump
from evidence import capacity
from evidence.custody import event, vault
from evidence.models import Receipt, StorageReservation, WorkingCopy
from reviews.models import ReportVersion
from workflow.models import Job
from operations.archive import (
    ArchiveKeys, RELEASE, direct, fingerprint, manifest_path, material, next_run, seal, verify,
)
from operations.archive_pipe import postgres_stream
from operations.checkpoints import snapshot as checkpoint
from operations.protection import decrypt, encrypt
from operations.backups import directory, enqueue, preview
from operations.models import BackupSchedule, BackupAttempt, BackupBundle, ManifestItem


def key():
    return ArchiveKeys(bytes.fromhex(os.environ["KASHIF_ARCHIVE_KEY"]),
                       bytes.fromhex(os.environ["KASHIF_LEGACY_ARCHIVE_KEY"]))


def catalogue():
    """Count domain tables inside the same MVCC snapshot as pg_dump."""
    with connection.cursor() as cursor:
        names = connection.introspection.table_names(cursor)
        result = {}
        for name in sorted(names):
            if re.fullmatch("k_[a-z_0-9]+",name):
                cursor.execute("SELECT count(*) FROM "+connection.ops.quote_name(name))
                result[name] = cursor.fetchone()[0]
    return result


def collect(folder,keys,budget):
    assets = []
    for kind,rows in (("original",Receipt.objects.all()),
                      ("working",WorkingCopy.objects.filter(state="ready",removed_at=None)),
                      ("report",ReportVersion.objects.filter(replaced_at=None))):
        for ref,storage,digest in rows.values_list("pk","storage_key","sha256").iterator():
            file = material(folder,kind,storage)
            file.parent.mkdir(exist_ok=True,mode=0o700)
            with vault().path(kind,storage).open("rb") as src:
                info = encrypt(src,file,keys.current,kind+"/"+storage.hex,budget)
            if info["sha256"]!=digest:
                raise ValueError("Vault member changed")
            assets.append(dict(kind=kind,ref=str(ref),key=str(storage),**info))
    return assets


@transaction.atomic
def export(folder,ref,budget):
    """Concurrent replacement or missing material causes verification to fail closed."""
    with connection.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        cur.execute("SELECT pg_export_snapshot(),transaction_timestamp()")
        snapshot,cutoff = cur.fetchone()
    db = connection.settings_dict
    container = os.environ["KASHIF_ARCHIVE_DB"]
    keys = key()
    dump = direct(folder/"database.dump")
    with postgres_stream(container,"pg_dump","--format=custom","--no-owner","--no-acl",
                         "--snapshot="+snapshot,"-U",db["USER"],"-d",db["NAME"]) as stream:
        info = encrypt(stream,dump,keys.current,"database",budget)
    # Read the entire archive as SQL to a null sink without executing it.
    with postgres_stream(container,"pg_restore","--file=/dev/null") as stream:
        decrypt(dump,keys.current,"database",stream)
    return seal(folder,ref,cutoff,collect(folder,keys,budget),catalogue(),info,keys,checkpoint(),budget)


def projection():
    """Reserve a conservative database dump plus every current vault byte and stream overhead."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_database_size(current_database())")
        database_bytes = cursor.fetchone()[0]
    return max(1, 2 * database_bytes + vault().used_bytes() + 64 * 1024**2)


def register(data,digest,attempt=None,actor=None):
    ref = UUID(data["ref"])
    row = BackupBundle.objects.create(attempt=attempt,manifest_ref=ref,manifest_digest=digest,storage_key=ref,
        source="created" if attempt else "rediscovered",format_version=2 if data["release"]==RELEASE else 1,schema_release=data["release"],
        cutoff_at=datetime.fromisoformat(data["cutoff"]),verified_at=now(),verified_by=actor)
    items = [ManifestItem(bundle=row,kind="database",original_ref=ref,size_bytes=data["size"],sha256=data["database"])]
    items.extend(ManifestItem(bundle=row,kind=item["kind"],original_ref=UUID(item["ref"]),
                              size_bytes=item["size"],sha256=item["sha256"]) for item in data["assets"])
    ManifestItem.objects.bulk_create(items,batch_size=500)
    return row


def backup(job):
    row = BackupAttempt.objects.select_related("manager","schedule__manager").get(job=job,state="running")
    actor = row.manager or row.schedule.manager
    if not actor.is_active or actor.role!="manager" or (row.schedule_id and not row.schedule.enabled):
        raise ValueError("Invalid authority")
    ref = job.effect_key
    final = direct(directory()/ref.hex)
    reservation = None
    if not final.exists():
        stage = direct(directory()/("pending-"+uuid4().hex))
        try:
            with transaction.atomic():
                reservation = capacity.reserve(None, None, "archive", ref, projection())
            stage.mkdir(mode=0o700)
            digest = export(stage,ref,capacity.ArchiveBudget(reservation))
            verify(stage,digest,key())
            stage.rename(final)
        except Exception:
            if reservation is not None:
                with transaction.atomic():
                    capacity.lock()
                    capacity.release(reservation)
            raise
    else:
        try:
            reservation = capacity.for_object("archive", ref)
        except StorageReservation.DoesNotExist:
            # Archives created before capacity reservations remain accounted by
            # physical free space and are not rewritten during catalogue recovery.
            reservation = None
    digest = fingerprint(manifest_path(final))
    data = verify(final,digest,key())
    if data["ref"]!=str(ref):
        raise ValueError("Manifest mismatch")
    with transaction.atomic():
        register(data,digest,row)
        if reservation is not None:
            capacity.lock()
            capacity.stored(reservation)
        bump(row,state="verified",ended_at=now())
        event(job,"done","archive_verified")


@transaction.atomic
def schedule():
    for row in BackupSchedule.objects.select_for_update().filter(enabled=True,next_run_at__lte=now()):
        if row.manager.is_active and row.manager.role=="manager":
            enqueue(rule=row)
        bump(row,next_run_at=next_run(now(),row.local_time,row.zone,row.weekday))


@transaction.atomic
def cleanup(job):
    """Only explicitly confirmed excess scheduled archives can leave the active catalogue."""
    from access.models import RequestRecord
    record = RequestRecord.objects.select_related("actor").get(pk=job.request_id)
    if record.action!="cleanup" or record.actor.role!="manager" or not record.actor.is_active:
        raise ValueError("Cleanup authority changed")
    list(BackupSchedule.objects.select_for_update().values_list("pk",flat=True))
    check,eligible = preview()
    intent = job.jobevent_set.get(sequence=1).data
    if not eligible or intent["digest"]!=check["digest"]:
        raise ValueError("Stale eligibility")
    # Verify all retained backups first. A corrupt last copy never permits cleanup.
    for bundle in BackupBundle.objects.filter(removed_at=None):
        verify(directory()/bundle.storage_key.hex,bundle.manifest_digest,key())
    if preview()[0]!=check:
        raise ValueError("Expired preview")
    for row in eligible:
        bump(row,removed_at=now())
        transaction.on_commit(lambda row=row: remove_verified(row),robust=True)
    event(job,"done","archives_retired")


def remove_verified(row):
    """Delete exactly the signed members, never an arbitrary directory tree."""
    folder = direct(directory()/row.storage_key.hex)
    data = verify(folder,row.manifest_digest,key())
    for asset in data["assets"]:
        material(folder,asset["kind"],asset["key"]).unlink()
    for kind in {item["kind"] for item in data["assets"]}:
        direct(folder/kind).rmdir()
    manifests = ("manifest.enc",) if data["release"]==RELEASE else ("manifest.json","manifest.mac")
    for name in ("database.dump",*manifests):
        direct(folder/name).unlink()
    folder.rmdir()


def process():
    job = Job.objects.filter(queue="archives",state="queued").order_by("created_at").first()
    if not job:
        return
    try:
        if job.owner_type=="storage.backup":
            backup(job)
        elif job.owner_type=="storage.restore":
            from operations.recovery import recover
            recover(job,key())
        elif job.owner_type=="storage.rediscover":
            from operations.recovery import rediscover
            rediscover(job,key(),register)
        elif job.owner_type=="storage.cleanup":
            cleanup(job)
        else:
            raise ValueError("Unsupported work")
    except (ValueError,OSError,KeyError,subprocess.SubprocessError):
        with transaction.atomic():
            row = BackupAttempt.objects.filter(job=job,state="running").first()
            if row:
                bump(row,state="failed",ended_at=now(),reason_code="archive_failed")
            if job.owner_type=="storage.restore":
                from operations.recovery import RestoreAttempt, check
                target = RestoreAttempt.objects.get(job=job)
                check(target,"recovery",False,"Integrity, isolation or restoration checks failed.")
                bump(target,state="failed",ended_at=now())
            event(job,"failed","archive_failed")


class Command(BaseCommand):
    help = "Run registered local archive requests"

    def add_arguments(self,parser):
        parser.add_argument("--once",action="store_true")

    def handle(self,*args,**options):
        with connection.cursor() as cur:
            cur.execute("SELECT pg_try_advisory_lock(41091)")
            if not cur.fetchone()[0]:
                raise RuntimeError("Archive runner already active")
        root = directory()
        root.mkdir(mode=0o700,parents=True,exist_ok=True)
        while True:
            direct(root/".service").touch(mode=0o600)
            schedule()
            process()
            if options["once"]:
                return
            sleep(3)
