"""Restore only into a fresh, networkless PostgreSQL instance. Never attach a web process."""
from contextlib import contextmanager
import os
import re
import secrets
import subprocess
from time import monotonic, sleep

from django.conf import settings
from django.db import transaction
from django.utils.timezone import now

from access.mandates import bump
from access.models import RequestRecord
from evidence.custody import event
from .archive import direct, fingerprint, material, read_member, TARGET, verify
from .archive_pipe import postgres_stream
from .backups import directory
from .checkpoints import GROUPS, snapshot, statement
from .models import RestoreAttempt, RestoreCheck, BackupBundle


def docker(*args,**options):
    return subprocess.run(["docker",*args],check=True,timeout=300,
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,**options).stdout


def local(container,*args,**options):
    return docker("exec","-i","--user","postgres",container,*args,**options)


@contextmanager
def isolated(ref):
    """Pin the local image by ID. No host mounts, published ports, external image pulls or shared volumes."""
    source = os.environ["KASHIF_ARCHIVE_DB"]
    if settings.ENVIRONMENT=="desktop":
        # Only the archiver mounts this Unix socket. The lab has no network.
        import psycopg
        from psycopg import sql
        name = "lab_"+ref.hex
        with psycopg.connect(host="/lab", user="postgres", dbname="postgres",
                             autocommit=True, connect_timeout=5) as admin:
            admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
            try:
                yield name
            finally:
                admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))
        return
    if not re.fullmatch("[a-f0-9]{64}",source):
        raise ValueError("Unknown source")
    image = docker("inspect","--format","{{.Image}}",source).decode().strip()
    if not re.fullmatch("sha256:[a-f0-9]{64}",image):
        raise ValueError("Unknown local image")
    ephemeral = settings.ENVIRONMENT=="test"
    name = "kashif-recovery-"+ref.hex
    options = ["--rm"] if ephemeral else []
    lab = docker("run","--detach","--pull=never","--network","none","--name",name,
                 "--label","kashif.isolated=true","--env","POSTGRES_PASSWORD",*options,image,
                 "postgres","-c","listen_addresses=",env=dict(os.environ,POSTGRES_PASSWORD=secrets.token_hex(32))
                 ).decode().strip()
    if lab==source or not re.fullmatch("[0-9a-f]{64}",lab):
        raise ValueError("Unexpected recovery identity")
    try:
        deadline=monotonic()+45
        while True:
            try:
                # PID 1 is postgres only after the image finishes its initialisation phase.
                if local(lab,"cat","/proc/1/comm").strip()==b"postgres":
                    local(lab,"pg_isready","-U","postgres","-d","postgres")
                    break
            except subprocess.CalledProcessError:
                pass
            if monotonic()>deadline:
                raise ValueError("Target unavailable")
            sleep(.5)
        yield lab
    finally:
        docker("stop","--timeout","15",lab)


def query(lab,statement):
    if settings.ENVIRONMENT=="desktop":
        if not re.fullmatch("lab_[a-f0-9]{32}",lab):
            raise ValueError("Unknown lab")
        return subprocess.run(["psql","-XAt","-v","ON_ERROR_STOP=1","-h","/lab","-U","postgres",
                               "-d",lab,"-c",statement],check=True,timeout=300,
                              capture_output=True,env={"PATH":os.environ["PATH"]}).stdout.decode().strip()
    return local(lab,"psql","-XAt","-v","ON_ERROR_STOP=1","-U","postgres","-d","postgres",
                 "-c",statement).decode().strip()


def check(row,kind,valid,reason,*,source=None,until=None):
    source = source or row.bundle
    RestoreCheck.objects.create(restore=row,kind=kind,source_ref=source.manifest_ref,
        covered_until=until or source.cutoff_at,checked_at=now(),reviewer=row.manager,
        outcome="verified" if valid else "blocked",reason=reason)


def comparison(job,bundle,key):
    """A later encrypted record can reveal conflicts. It cannot independently grant access."""
    ref = job.jobevent_set.get(sequence=1).data.get("comparison_id")
    if not ref:
        return None, None
    source = BackupBundle.objects.filter(pk=ref,removed_at=None,format_version=2,
        cutoff_at__gt=bundle.cutoff_at).first()
    if not source:
        raise ValueError("Later snapshot unavailable")
    data = verify(direct(directory()/source.storage_key.hex),source.manifest_digest,key)
    record = data.get("checkpoint")
    if (data["ref"]!=str(source.manifest_ref) or not isinstance(record,dict)
            or record.keys()!=GROUPS.keys() or not all(isinstance(v,str) and re.fullmatch(
                r"[a-f0-9]{64}",v) for v in record.values())):
        raise ValueError("Missing comparison record")
    return source,record


def reconcile(row,lab,source,record,*,has_pdf):
    """An empty replacement database is not evidence of a current authorization."""
    restored = dict(line.split("|") for line in query(lab,statement(has_pdf=has_pdf)).splitlines())
    at = now()
    live = snapshot()
    valid = True
    for kind in GROUPS:
        match = restored[kind]==live[kind]
        # The live check is identified by this request and the time of its own read.
        RestoreCheck.objects.create(restore=row,kind=kind,source_ref=row.job_id,
            checked_at=now(),covered_until=at,reviewer=row.manager,
            outcome="verified" if match else "blocked",
            reason="Matches the live register." if match else "The live register does not confirm this snapshot.")
        valid = valid and match
        if source:
            agrees = restored[kind]==record[kind]
            check(row,"comparison_"+kind,agrees,
                  "Matches the later archive at its cutoff." if agrees else
                  "A later archive records different revisions. Keep access blocked.",source=source)
            valid = valid and agrees
    return valid


def recover(job,key):
    row = RestoreAttempt.objects.select_related("bundle","manager").get(job=job,state="running")
    if row.target_ref!=TARGET or row.bundle.removed_at or not row.manager.is_active or row.manager.role!="manager":
        raise ValueError("Unavailable target or authority")
    source = direct(directory()/row.bundle.storage_key.hex)
    data = verify(source,row.bundle.manifest_digest,key)
    if data["ref"]!=str(row.bundle.manifest_ref):
        raise ValueError("Unexpected manifest")
    check(row,"manifest",True,"Archive authentication and content digests match.")
    newer,record = comparison(job,row.bundle,key)
    with isolated(row.pk) as lab:
        with postgres_stream(lab,"pg_restore","--exit-on-error","--no-owner","--no-acl",
                             "--single-transaction","-U","postgres","-d","postgres") as stream:
            read_member(source,data,key,stream)
        if not data["counts"] or not all(re.fullmatch(r"k_[a-z_0-9]+",t) for t in data["counts"]):
            raise ValueError("Unknown relation")
        counts=" UNION ALL ".join(f"SELECT '{name}',count(*) FROM {name}" for name in data["counts"])
        loaded = dict(line.split("|") for line in query(lab,counts).splitlines())
        if {n:int(v) for n,v in loaded.items()}!=data["counts"]:
            raise ValueError("Table count mismatch")
        check(row,"database",True,"Restored table counts match. PostgreSQL rebuilt the constraints.")
        # No recovery target should carry a usable browser session from the original deployment.
        query(lab,"DELETE FROM django_session; DELETE FROM k_active_session; "
                  "UPDATE k_backup_schedule SET enabled=false,next_run_at=NULL WHERE enabled")
        # Compare the restored references before exposing even a local offline copy of the files.
        refs = query(lab,"SELECT 'original',id,storage_key,sha256 FROM k_receipt UNION ALL "
                         "SELECT 'working',id,storage_key,sha256 FROM k_working_copy WHERE state='ready' AND removed_at IS NULL UNION ALL "
                         "SELECT 'report',id,storage_key,sha256 FROM k_report_version WHERE replaced_at IS NULL")
        expected = {"|".join([a["kind"],a["ref"],a["key"],a["sha256"]]) for a in data["assets"]}
        if set(refs.splitlines())!=expected:
            raise ValueError("Reference mismatch")
        has_pdf = "k_report_pdf" in data["counts"]
        if has_pdf and query(lab,"SELECT count(*) FROM k_report_pdf p JOIN k_report_version v ON v.id=p.edition_id "
                            "WHERE (p.content IS NULL)<>(v.replaced_at IS NOT NULL) OR "
                            "p.sha256<>encode(sha256(p.content),'hex')")!="0":
            raise ValueError("Restored print copy mismatch")
        valid = reconcile(row,lab,newer,record,has_pdf=has_pdf)
        if valid:
            # Recovered plaintext belongs only to the isolated lab, never in the backup tree.
            staged = direct(directory().parent/"recovery-labs"/row.pk.hex)
            staged.mkdir(mode=0o700,parents=True)
            for item in data["assets"]:
                output = material(staged,item["kind"],item["key"])
                output.parent.mkdir(mode=0o700,exist_ok=True)
                with output.open("xb") as dest:
                    read_member(source,data,key,dest,item)
                if fingerprint(output)!=item["sha256"]:
                    raise ValueError("Restored asset mismatch")
        check(row,"assets",valid,"References and restored hashes match." if valid else "Material withheld.")
    with transaction.atomic():
        bump(row,state="verified" if valid else "blocked",ended_at=now())
        event(job,"done" if valid else "failed","restore_verified" if valid else "restore_blocked")


@transaction.atomic
def rediscover(job,key,register):
    record = RequestRecord.objects.select_related("actor").get(pk=job.request_id)
    if record.action!="rediscover" or record.actor.role!="manager" or not record.actor.is_active:
        raise ValueError("Authority changed")
    digest = job.jobevent_set.get(sequence=1).data["digest"]
    data = verify(direct(directory()/job.owner_ref.hex),digest,key)
    if str(job.owner_ref)!=data["ref"] or BackupBundle.objects.filter(manifest_ref=job.owner_ref).exists():
        raise ValueError("Duplicate manifest")
    register(data,digest,actor=record.actor)
    event(job,"done","archive_recovered")
