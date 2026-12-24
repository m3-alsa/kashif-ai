"""Process a local Word request. Never publish an unchecked file or stale approval."""
from hashlib import sha256

from django.db import transaction
from django.utils.timezone import now

from access.mandates import bump, require, visible
from access.models import Account, DecisionContext, RequestRecord
from access.services import Denied, lock_directory
from evidence.custody import vault, event
from workflow.models import Job

from .models import Report, ReportVersion
from .report_data import content, preview
from .reports import OWNER
from .word import RELEASE, render, verify


def publish(job):
    """The queued digest pins both content and release across worker restarts."""
    request = RequestRecord.objects.only("actor_id","period_key").get(pk=job.request_id)
    actor = Account.objects.only("id","is_active","role").get(pk=request.actor_id)
    require(actor.is_active and actor.role=="reviewer")
    assignment = dict(pk=job.engagement_id,period=request.period_key)
    require(visible(actor).filter(**assignment).exists())
    report = Report.objects.get(pk=job.owner_ref,engagement_id=job.engagement_id)
    require(not ReportVersion.objects.filter(report=report,replaced_at=None).exists())
    data = content(report)
    check = preview(report,data)
    intent = job.jobevent_set.get(sequence=1).data
    require(not check["issues"] and check["preview_digest"]==intent["preview_digest"])
    file = render(data)
    fingerprint = sha256(file).hexdigest()
    store = vault()
    try:
        store.put("report",job.effect_key,file)
    except FileExistsError:
        # Recover only the exact deterministic output after an interrupted commit.
        pass
    status,_,persisted = store.inspect("report",job.effect_key,fingerprint)
    require(status=="verified")
    verify(persisted,data)
    case = visible(actor).filter(**assignment).first()
    require(case is not None)
    stamp = now()
    context = DecisionContext.objects.create(engagement=case,client_id=case.client_id,actor=actor,
        actor_role=actor.role,assignment_id=request.period_key,scope_version_id=case.scope_version_id,
        authorization_id=case.scope_version.authorization_id,action="issueReport",decided_at=stamp)
    ReportVersion.objects.create(report=report,engagement=case,decision_id=report.decision_id,
        revision=1,template_release=RELEASE,body=data,storage_key=job.effect_key,sha256=fingerprint,
        issued_by=actor,authority=context,issued_at=stamp)
    bump(report,updated_at=stamp)


@transaction.atomic
def publish_next():
    """Consume one queued report on the local worker, with an atomic success boundary."""
    queued = Job.objects.filter(owner_type=OWNER,state="queued",queue="reports")
    if not queued.exists():
        return
    lock_directory()
    job = queued.select_for_update(skip_locked=True).order_by("created_at","pk").first()
    if not job:
        return
    try:
        with transaction.atomic():
            publish(job)
    except (OSError,ValueError,Denied,KeyError):
        event(job,"failed","report_blocked")
    else:
        event(job,"done","report_verified")
