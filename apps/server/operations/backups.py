"""Manager requests. Only the separate local archive service handles database exports."""
from datetime import timedelta
from hashlib import sha256
import json
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfoNotFoundError

from django.conf import settings
from django.db.models import Sum
from django.utils.timezone import now
from rest_framework import serializers as s

from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require
from access.models import RequestRecord
from access.services import Denied, recorded_write, require_version
from evidence.custody import event
from workflow.models import Job
from .archive import DESTINATION, TARGET, direct, next_run
from .models import BackupAttempt, BackupBundle, BackupSchedule, RestoreAttempt, RestoreCheck

PAGES = {"checks","restores","backups","bundles","schedules","locations"}
READS = {"restoreStatus","backupStatus","cleanupPreview"}
WRITES = {"restore","rediscover","newSchedule","updateSchedule","backup","cleanup"}


def directory():
    return direct(Path(settings.EVIDENCE_ROOT).parent/"archives")


def online():
    try:
        pulse = direct(directory()/".service")
        return pulse.is_file() and 0<=now().timestamp()-pulse.stat().st_mtime<90
    except (OSError,ValueError):
        return False


class ScheduleInput(s.Serializer):
    destination_ref = s.UUIDField()
    cadence = s.ChoiceField(choices=("daily","weekly"))
    local_time = s.RegexField(r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    weekday = s.IntegerField(required=False,min_value=1,max_value=7)
    zone = s.RegexField(r"^[A-Za-z0-9_+/-]{1,64}$")
    keep_count = s.IntegerField(min_value=1,max_value=9999)
    enabled = s.BooleanField()


class Manual(s.Serializer):
    destination_ref = s.UUIDField()
    reason = s.CharField(max_length=4000)


class Recovery(s.Serializer):
    manifest_digest = s.RegexField(r"^[0-9a-f]{64}$")
    isolated_target_ref = s.UUIDField()
    confirmed = s.BooleanField()
    comparison_id = s.UUIDField(required=False)


class Manifest(s.Serializer):
    manifest_digest = s.RegexField(r"^[0-9a-f]{64}$")
    manifest_ref = s.UUIDField()


class Cleanup(s.Serializer):
    reason = s.CharField(max_length=4000)
    confirmed = s.BooleanField()
    digest = s.RegexField(r"^[a-f0-9]{64}$")


def plan(data):
    require(data["destination_ref"]==DESTINATION,"destination_ref")
    require((data["cadence"]=="weekly")==("weekday" in data),"weekday")
    try:
        scheduled = next_run(now(),data["local_time"],data["zone"],data.get("weekday"))
    except (ZoneInfoNotFoundError,ValueError):
        raise Denied("invalid",422,field="zone") from None
    return dict(data,weekday=data.get("weekday"),next_run_at=scheduled if data["enabled"] else None)


def schedule(row):
    clock = str(row.local_time)[:5]
    return dict(id=row.pk,version=row.version,next_run_at=row.next_run_at,
                settings=dict(destination_ref=row.destination_ref,cadence=row.cadence,
                              local_time=clock,zone=row.zone,keep_count=row.keep_count,enabled=row.enabled,
                              **({"weekday":row.weekday} if row.weekday else {})))


def attempt(row):
    bundle = BackupBundle.objects.filter(attempt=row,removed_at=None).first()
    return dict(id=row.pk,state=row.state,job_id=row.job_id,version=row.version,bundle_id=bundle.pk if bundle else None)


def bundle(row):
    return dict(id=row.pk,size_bytes=row.size or 0,manifest_digest=row.manifest_digest,verified_at=row.verified_at,
                source=row.source,format_version=row.format_version,version=row.version,manifest_ref=row.manifest_ref,cutoff_at=row.cutoff_at)


def restoration(row):
    return dict(id=row.pk,job_id=row.job_id,state=row.state,bundle_id=row.bundle_id,
                target_ref=row.target_ref,version=row.version)


def check_view(row):
    return dict(id=row.pk,kind=row.kind,outcome=row.outcome,reason=row.reason,
                source_ref=row.source_ref,covered_until=row.covered_until,reviewer_id=row.reviewer_id)


def listing(action,parent):
    if action=="checks":
        return RestoreCheck.objects.filter(restore=found(RestoreAttempt.objects.all(),pk=parent)),check_view
    if action=="restores":
        return RestoreAttempt.objects.all(),restoration
    return {"schedules":(BackupSchedule.objects.all(),schedule),
            "backups":(BackupAttempt.objects.all(),attempt),
            "bundles":(BackupBundle.objects.filter(removed_at=None).annotate(size=Sum("manifestitem__size_bytes")),bundle)}[action]


def preview():
    """Manual copies and the newest verified bundle per schedule are always protected."""
    seen,eligible,rows = {},[],[]
    protected = removable = 0
    bundles = BackupBundle.objects.filter(removed_at=None).select_related("attempt__schedule").annotate(
        size=Sum("manifestitem__size_bytes")).order_by("-verified_at","pk")
    for row in bundles:
        rule = row.attempt.schedule if row.attempt_id else None
        if rule:
            seen[rule.pk] = seen.get(rule.pk,0)+1
        excess = bool(rule and seen[rule.pk]>rule.keep_count and not
                      RestoreAttempt.objects.filter(bundle=row,state__in=("running","reconciling")).exists())
        rows.append((str(row.pk),row.manifest_digest,row.version,rule.version if rule else 0,excess))
        if excess:
            eligible.append(row)
            removable+=row.size or 0
        else:
            protected+=row.size or 0
    expiry = now().replace(second=0,microsecond=0)+timedelta(minutes=1)
    digest = sha256(json.dumps([rows,expiry.isoformat()]).encode()).hexdigest()
    return dict(digest=digest,expires_at=expiry,eligible_bytes=removable,protected_bytes=protected),eligible


def read(action,pk):
    if action=="restoreStatus":
        return restoration(found(RestoreAttempt.objects.all(),pk=pk))
    if action=="locations":
        ready = online()
        return dict(items=[dict(id=DESTINATION,label="Local private archive",purpose="backup",available=ready),
                           dict(id=TARGET,label="Isolated recovery lab",purpose="isolated_restore",available=ready)],
                    total=2,next_cursor=None)
    if action=="cleanupPreview":
        return preview()[0]
    return attempt(found(BackupAttempt.objects.all(),pk=pk))


def enqueue(record=None,manager=None,rule=None):
    ref = uuid4()
    job = Job.objects.create(owner_type="storage.backup",owner_ref=ref,request_id=record.pk if record else None,
                             queue="archives",effect_key=uuid4())
    row = BackupAttempt.objects.create(id=ref,manager=manager,schedule=rule,job=job,
                                       destination_ref=DESTINATION,started_at=now())
    event(job,"queued","backup_requested")
    return row


def write(request,live,action,pk):
    key = identifier(request,"Idempotency-Key")
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991) if action in ("updateSchedule","restore") else None
    data = payload(request,action,{"backup":Manual,"cleanup":Cleanup,"restore":Recovery,"rediscover":Manifest}.get(action,ScheduleInput))
    model = {"backup":BackupAttempt,"cleanup":Job,"restore":RestoreAttempt,"rediscover":Job}.get(action,BackupSchedule)

    def apply():
        if action=="newSchedule":
            return BackupSchedule.objects.create(manager=request.actor,**plan(data))
        if action=="updateSchedule":
            row = found(BackupSchedule.objects.select_for_update(),pk=pk)
            require_version(row,version)
            return bump(row,manager=request.actor,**plan(data))
        require(online())
        record = RequestRecord.objects.get(actor=request.actor,period_key=live.pk,action=action,request_key=key)
        if action=="backup":
            require(data["destination_ref"]==DESTINATION,"destination_ref")
            return enqueue(record,request.actor)
        if action=="rediscover":
            require(not BackupBundle.objects.filter(manifest_ref=data["manifest_ref"]).exists())
            job = Job.objects.create(owner_type="storage.rediscover",owner_ref=data["manifest_ref"],
                                     request_id=record.pk,queue="archives",effect_key=uuid4())
            event(job,"queued","discover_requested",digest=data["manifest_digest"])
            return job
        if action=="restore":
            require(data["confirmed"] and data["isolated_target_ref"]==TARGET,"isolated_target_ref")
            bundle = found(BackupBundle.objects.all(),pk=pk,removed_at=None)
            require_version(bundle,version)
            require(bundle.manifest_digest==data["manifest_digest"])
            context = {}
            if "comparison_id" in data:
                newer = found(BackupBundle.objects.all(),pk=data["comparison_id"],removed_at=None)
                require(newer.format_version==2 and newer.cutoff_at>bundle.cutoff_at,"comparison_id")
                context["comparison_id"] = str(newer.pk)
            ref = uuid4()
            job = Job.objects.create(owner_type="storage.restore",owner_ref=ref,request_id=record.pk,
                                     queue="archives",effect_key=uuid4())
            stamp = now()
            row = RestoreAttempt.objects.create(id=ref,job=job,manager=request.actor,bundle=bundle,target_ref=TARGET,
                                                 confirmed_at=stamp,started_at=stamp)
            event(job,"queued","restore_requested",**context)
            return row
        check,eligible = preview()
        require(data["confirmed"] and eligible and check["digest"]==data["digest"])
        job = Job.objects.create(owner_type="storage.cleanup",owner_ref=record.pk,request_id=record.pk,
                                 queue="archives",effect_key=uuid4())
        event(job,"queued","cleanup_requested",digest=check["digest"])
        return job

    row = recorded_write(request,live,action,key,version,data,model,apply)
    if isinstance(row,Denied):
        return row
    request.target = row
    if action=="backup":
        return dict(backup_id=row.pk,job_id=row.job_id,state="queued")
    if action=="restore":
        return dict(restore_id=row.pk,job_id=row.job_id,state="queued")
    if action in ("cleanup","rediscover"):
        return dict(job_id=row.pk,state="queued")
    return schedule(row)
