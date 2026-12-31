"""Local scheduler for synthetic tasks and independent file copies. AMQP never carries user data or options."""
from datetime import timedelta
import os
from pathlib import Path
from threading import Event, Thread
from time import monotonic,sleep

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import close_old_connections, connections, transaction
from django.utils import timezone
from django.db.models import Exists, OuterRef, Q

from evidence.custody import prepare_next
from reviews.publisher import publish_next
from reviews.advisor import Advisor
from evidence.processor import ReaderLanes
from operations.health import Sampler
from operations.maintenance import due
from operations.models import Component
from operations.inbox import task_notice
from operations.records import measure
from access.mandates import bump
from access.models import Assignment, Engagement, RequestRecord
from access.services import lock_directory
from workflow import broker, jobs, outbox, sample
from workflow.envelope import decode
from workflow.models import Job, OutboxEvent, Task


def eligible(task, rows, root=None):
    """Recheck live authority and trust on every block. Supersession preserves a trusted pin."""
    now=jobs.now()
    case=Engagement.objects.filter(pk=task.engagement_id,status="active",client__active=True,
        starts_at__lte=now,ends_at__gt=now,scope_version__effective_at__lte=now,
        scope_version__authorization__revoked_at__isnull=True,scope_version__authorization__purpose="assessment",
        scope_version__authorization__starts_at__lte=now,scope_version__authorization__ends_at__gt=now)
    grant=Assignment.objects.filter(engagement_id=task.engagement_id,role="analyst",account__is_active=True,
        starts_at__lte=now,ends_at=None)
    if root and root.owner_type == sample.EVIDENCE:
        command = RequestRecord.objects.only("period_key","actor_id").get(pk=task.summary.get("resume_request",root.request_id))
        grant = grant.filter(pk=command.period_key, account_id=command.actor_id)
    return case.exists() and grant.exists() and all(r.profile_version.profile.active and
        r.profile_version.state in ("published","retired") for r in rows if r.state not in sample.FINAL)


@transaction.atomic
def step(job_id,message):
    """A cursor consumes at most one delivery. A later command supersedes earlier wake-ups."""
    lock_directory()
    root=Job.objects.filter(pk=job_id,owner_type__in=sample.ROOTS,queue=sample.QUEUE,contract_version=1).first()
    if not root:
        return "invalid"
    task=Task.objects.select_for_update().get(pk=root.owner_ref,engagement_id=root.engagement_id)
    root=Job.objects.select_for_update().get(pk=job_id)
    sent=OutboxEvent.objects.filter(job=root,message_id=message,topic=sample.QUEUE).first()
    if not sent:
        return "invalid"
    if root.state!="queued" or not root.jobevent_set.filter(pk=sent.event_ref,sequence=root.last_seq).exists():
        return "duplicate"
    if root.available_at>jobs.now():
        return "busy"
    rows=list(task.operation_set.select_related("profile_version__profile").order_by("position"))
    if root.owner_type == sample.EVIDENCE:
        # Only a committed unit may finish under ordinary disablement. Do not start a successor.
        from workflow import evidence_run
        for row in rows:
            if row.state in ("running","pausing","cancelling"):
                evidence_run.advance(task, row, task.state == "cancelling")
    if task.state!="cancelling" and not eligible(task,rows,root):
        for row in rows:
            if root.owner_type == sample.ROOT and row.state in ("running","pausing"):
                sample.change(row,"paused","authority_or_reader",checkpoint={"done":row.progress_done})
        changed = task.state != "waiting"
        if changed:
            bump(task,state="waiting")
        draining = root.owner_type == sample.EVIDENCE and any(r.state in ("running","pausing","cancelling") for r in rows)
        sample.record(root,"queued" if draining else "waiting","authority_or_reader",
                      delay=sample.STEP if draining else None)
        if changed:
            task_notice(task,f"{root.pk}:{root.last_seq}")
    else:
        sample.settle(task,root,rows)
    return "done"


@transaction.atomic
def recover():
    """A confirmed message lost with a broker can be reissued at its original cursor."""
    now=jobs.now()
    recent=OutboxEvent.objects.filter(job_id=OuterRef("pk"),topic=sample.QUEUE).filter(
        Q(confirmed_at__isnull=True)|Q(confirmed_at__gt=now-timedelta(seconds=30)))
    root=Job.objects.select_for_update(skip_locked=True).filter(~Exists(recent),owner_type__in=sample.ROOTS,
            state="queued",available_at__lte=now).order_by("available_at").first()
    if root:
        sample.dispatch(root,root.jobevent_set.get(sequence=root.last_seq))


def cycle(ch, committed=None):
    attempt=outbox.reserve(sample.QUEUE)
    if attempt:
        broker.send(ch,attempt.outbox)
        outbox.record(attempt,"confirmed")
    method, props, body=ch.basic_get(sample.QUEUE,auto_ack=False)
    if not method:
        return False
    try:
        delivery=decode(body,props.message_id)
    except ValueError:
        ch.basic_reject(method.delivery_tag,requeue=False)
        return True
    state=step(*delivery)
    if committed is not None:
        # Test only. AMQP can redeliver uncommitted work after a busy response
        # or connection loss. Only a successful atomic step consumes a cursor.
        if delivery in committed and state!="duplicate":
            raise RuntimeError("Duplicate delivery advanced a checkpoint")
        if state=="done":
            committed.add(delivery)
            ch.basic_reject(method.delivery_tag,requeue=True)
            return True
    if state in ("done","duplicate"):
        ch.basic_ack(method.delivery_tag)
    else:
        ch.basic_reject(method.delivery_tag,requeue=state=="busy")
    return True


def local_tick(sampler, advisor, readers, next_repair):
    """Database-backed work remains available even during a blocked AMQP handshake."""
    close_old_connections()
    if monotonic() >= next_repair:
        from remediation.expiry import process_expiries
        recover()
        process_expiries()
        next_repair = monotonic() + 10
    sampler.tick()
    admit = sampler.monitor.gate.permit(monotonic())
    if admit:
        prepare_next()
        publish_next()
        readers.tick()
    advisor.tick(admit=admit)
    if settings.ENVIRONMENT == "desktop":
        Path("/tmp/worker-ready").touch(mode=0o600)
    return next_repair


def requested(code, started):
    if settings.ENVIRONMENT != "desktop":
        return False
    options = Component.objects.filter(code=code).values_list("settings", flat=True).first()
    return bool(options and due(options,started,timezone.now()))


def drained(readers, advisor):
    return advisor.pending is None and all(task.done() for task in readers.active.values())


def transport(stop):
    """Only this thread owns Pika objects. Django connections are thread-local."""
    committed = set() if settings.ENVIRONMENT == "test" else None
    while not stop.is_set():
        try:
            close_old_connections()
            started = timezone.now()
            with broker.channel(sample.QUEUE) as ch:
                next_broker = check = 0
                while not stop.is_set():
                    close_old_connections()
                    if monotonic()>=check:
                        if requested("foundation.broker",started):
                            break
                        check = monotonic()+3
                    busy = cycle(ch, committed)
                    if monotonic() >= next_broker:
                        measure("ready", jobs.now(), os.environ.get("KASHIF_MQ_RELEASE", "unknown"),connected=started)
                        next_broker = monotonic() + 30
                    if not busy:
                        ch.connection.sleep(.18)
        except broker.TRANSPORT_ERRORS:
            measure("unavailable", jobs.now())
            close_old_connections()
            stop.wait(5)


class Command(BaseCommand):
    help = "Process local files and reports independently of broker-backed tasks"

    def handle(self, *args, **kwargs):
        next_repair = 0
        sampler, advisor, readers = Sampler(), Advisor(), ReaderLanes()
        stop = Event()
        channel = Thread(target=transport, args=(stop,), name="workflow-transport", daemon=True)
        channel.start()
        check = 0
        while channel.is_alive():
            if monotonic()>=check:
                check = monotonic()+3
                if requested("foundation.samples",sampler.started):
                    # Keep completing in-flight model work, without admitting another file.
                    if not drained(readers,advisor):
                        advisor.check_at = monotonic()+4
                        advisor.tick(admit=False)
                        Path("/tmp/worker-ready").touch(mode=0o600)
                        sleep(.18)
                        check = 0
                        continue
                    stop.set()
                    channel.join(timeout=15)
                    readers.pool.shutdown()
                    advisor.lane.shutdown()
                    connections.close_all()
                    # The Compose restart policy starts a fresh worker. No host control socket.
                    return
            next_repair = local_tick(sampler, advisor, readers, next_repair)
            sleep(.18)
        # An unexpected database or programming error must fail the worker.
        raise RuntimeError("Workflow transport terminated unexpectedly")
