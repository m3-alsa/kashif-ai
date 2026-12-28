"""Process a local Word request. Never publish an unchecked file or stale approval."""
from hashlib import sha256

from django.db import transaction
from django.utils.timezone import now

from access.mandates import bump, readable, require, visible
from access.models import Account, DecisionContext, RequestRecord
from access.services import Denied, lock_directory
from evidence import capacity
from evidence.custody import vault, event
from evidence.vault import CapacityError
from workflow.models import Job

from .models import Report, ReportCorrection, ReportVersion
from .report_data import content, preview
from .reports import OWNER
from .report_changes import changes
from .models import ReportChange
from .word import RELEASE, render, verify


def publish(job):
    """The queued digest pins both content and release across worker restarts."""
    request = RequestRecord.objects.only("actor_id","period_key").get(pk=job.request_id)
    actor = Account.objects.only("id","is_active","role").get(pk=request.actor_id)
    require(actor.is_active and actor.role=="reviewer")
    assignment = dict(pk=job.engagement_id,period=request.period_key)
    intent = job.jobevent_set.get(sequence=1).data
    correction_id = intent.get("correction_id")
    cases = readable if correction_id else visible
    case = cases(actor).filter(**assignment).first()
    require(case is not None)
    report = Report.objects.select_for_update().get(pk=job.owner_ref,engagement_id=job.engagement_id)
    current = ReportVersion.objects.filter(report=report,replaced_at=None).first()
    pending = None
    if correction_id:
        pending = ReportCorrection.objects.select_for_update().filter(
            pk=correction_id,report=report,state="pending",previous=current).first()
        require(pending and current)
        report.working_text = pending.draft
    else:
        require(not current)
    release = intent.get("template_release", RELEASE)
    data = content(report, release)
    check = preview(report,data)
    require(not check["issues"] and check["preview_digest"]==intent["preview_digest"])
    file = render(data)
    fingerprint = sha256(file).hexdigest()
    store = vault()
    try:
        path = store.path("report", job.effect_key)
        reservation = capacity.reserve(actor.pk, case.pk, "report", job.effect_key, len(file),
                                       materialized=path.is_file())
        if reservation.state == "reserved":
            capacity.claim(reservation)
        if path.exists():
            # Recover only the exact deterministic output after an interrupted commit.
            require(path.is_file())
        else:
            store.put("report",job.effect_key,file)
    except CapacityError:
        raise Denied("storage_limit", 409) from None
    status,_,persisted = store.inspect("report",job.effect_key,fingerprint)
    require(status=="verified")
    verify(persisted,data)
    capacity.stored(reservation)
    stamp = now()
    context = DecisionContext.objects.create(engagement=case,client_id=case.client_id,actor=actor,
        actor_role=actor.role,assignment_id=request.period_key,scope_version_id=case.scope_version_id,
        authorization_id=case.scope_version.authorization_id,action="applyCorrection" if pending else "issueReport",
        decided_at=stamp)
    if current:
        old_key = current.storage_key
        delta = changes(current.body,data)
        bump(current,replaced_at=stamp,storage_key=None,body=None)
    edition = ReportVersion.objects.create(report=report,engagement=case,decision_id=report.decision_id,
        revision=current.revision+1 if current else 1,template_release=release,body=data,storage_key=job.effect_key,sha256=fingerprint,
        issued_by=actor,authority=context,issued_at=stamp)
    if pending:
        ReportChange.objects.create(edition=edition,changes=delta)
        bump(pending,state="applied",replacement=edition,completed_at=stamp,draft=None)
        bump(report,editor=actor,working_text=report.working_text,updated_at=stamp)
        # Rollback must leave the live file intact. Retire only the identified old bytes.
        def retire():
            if store.inspect("report",old_key,current.sha256)[0]=="verified":
                store.path("report",old_key).unlink(missing_ok=True)
        transaction.on_commit(retire,robust=True)
    else:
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
