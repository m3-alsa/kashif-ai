"""D01.2 test-only process failures on a disposable PostgreSQL and RabbitMQ pair."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import os
from pathlib import Path
import subprocess
import sys
from time import monotonic, sleep
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
import django

django.setup()
from django.db import IntegrityError, connection, connections, transaction
from operations.models import AuditEvent, HealthMeasurement
from workflow import broker, jobs
import pika
from workflow.models import Effect, Job, JobEvent, JobLease, OutboxEvent, PublishAttempt


def require(condition, label):
    if not condition:
        raise RuntimeError(label)


def wait_for(action, expected, timeout=18):
    """Poll boundedly for a real redelivery, including the post-crash reservation delay."""
    deadline = monotonic() + timeout
    while monotonic() < deadline:
        result = action()
        if result == expected:
            return
        require(result in ("idle", "busy"), f"{action.__name__}: {result}")
        sleep(0.25)
    raise RuntimeError(f"Timed out waiting for {expected}")


def crash(point):
    result = subprocess.run([sys.executable, "-B", __file__, point], timeout=30)
    require(result.returncode == 73, f"child did not stop at {point}")


def offline():
    require(broker.probe() == "unavailable", "broker was not stopped")
    from operations.models import Alert, Notification
    count=Notification.objects.filter(alert__isnull=False).count()
    require(broker.probe()=="unavailable" and Alert.objects.count()==1 and count>0
            and Notification.objects.filter(alert__isnull=False).count()==count, "repeated outage")
    key = uuid4()
    require(jobs.submit(key) == jobs.submit(key), "submission duplicated")
    require(broker.publish_one() == "unknown", "lost unavailable attempt")
    require(Job.objects.get().state == "queued" and OutboxEvent.objects.get().confirmed_at is None,
            "offline work disappeared")
    print("S11 offline: one queued job, one pending message, no confirmation", flush=True)


def replay():
    """Crash both sides of the broker handoff and compare receipts on replay."""
    require(broker.probe() == "ready", "broker did not recover")
    from operations.models import Alert, Notification
    from operations.records import measure
    first=Alert.objects.get()
    require(first.acknowledged_at and first.resolved_at, "lost acknowledgement after recovery")
    with transaction.atomic():
        stamp=jobs.now()
        measure("unavailable",stamp)
        second=Alert.objects.get(cycle=2)
        require(not second.acknowledged_at and not second.resolved_at, "cycle inherited acknowledgement")
        for _ in range(2):
            measure("unavailable",stamp+timedelta(days=1))
        notices=Notification.objects.filter(alert=second)
        require(notices.filter(kind="broker_reminder").count()==notices.filter(kind="broker_unavailable").count()>0,
                "daily reminder not unique")
        transaction.set_rollback(True)
    print("D05.2: resolution, independent second cycle and daily deduplication OK",flush=True)
    job = Job.objects.get()
    crash("publisher-loss")
    require(PublishAttempt.objects.filter(outcome="unknown").count() == 2, "lost publish history")
    require(OutboxEvent.objects.get().confirmed_at is None, "false publisher confirmation")
    wait_for(broker.publish_one, "confirmed")
    require(Job.objects.get().state == "queued", "publisher completed the job")
    crash("worker-loss")
    receipt = Effect.objects.get(job=job)
    wait_for(broker.consume_one, "duplicate")
    wait_for(broker.consume_one, "duplicate")
    require(broker.consume_one() == "idle", "extra deliveries")
    require(Effect.objects.get(job=job).pk == receipt.pk, "changed receipt")
    require(list(JobEvent.objects.filter(job=job).order_by("sequence").values_list(
        "sequence", "data__state")) == [(1, "queued"), (2, "leased"), (3, "done")], "cursor drift")
    job.refresh_from_db()
    require(job.last_seq == 3 and job.state == "done", "terminal state changed")
    require(AuditEvent.objects.filter(job=job).count() == 3, "duplicate audit")
    require(HealthMeasurement.objects.filter(readiness="unavailable").exists(), "missing outage")
    print("S10/S11: two process exits, two duplicate deliveries, one effect, cursor 1..3")


def fencing():
    job = jobs.submit(uuid4())
    message = OutboxEvent.objects.get(job_id=job).message_id
    require(jobs.claim(job, uuid4(), uuid4())[0] == "invalid", "wrong message accepted")
    _, old = jobs.claim(job, message, uuid4(), timedelta(seconds=1))
    sleep(1.1)

    def compete(_):
        try:
            return jobs.claim(job, message, uuid4())
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(compete, range(2)))
    require(sorted(r[0] for r in results) == ["busy", "leased"], "two owners")
    grant = next(grant for state, grant in results if state == "leased")
    require(grant.generation == 2, "unexpected generation")
    for action in (jobs.renew, jobs.finish):
        try:
            action(old)
        except jobs.StaleLease:
            continue
        raise RuntimeError("stale worker accepted")
    try:
        with transaction.atomic():
            row = Job.objects.get(pk=job)
            Effect.objects.create(job=row, lease=old, owner_type=row.owner_type,
                                  effect_key=row.effect_key, result_ref=uuid4())
    except IntegrityError as exc:
        require(exc.__cause__.sqlstate == "23514", "unexpected SQL guard error")
    else:
        raise RuntimeError("database fence failed")
    jobs.renew(grant)
    jobs.finish(grant)
    require(Effect.objects.filter(job_id=job).count() == 1, "duplicate takeover")
    require(not JobLease.objects.filter(job_id=job, released_at=None).exists(), "leaked grant")
    require(list(JobEvent.objects.filter(job_id=job).order_by("sequence").values_list(
        "sequence", flat=True)) == [1, 2, 3, 4, 5], "takeover cursor drift")
    require(broker.publish_one() == "confirmed", "late publish")
    require(broker.consume_one() == "duplicate", "late delivery changed the result")
    print("S12: concurrent takeover, stale renew/write/SQL denied, one effect, cursor 1..5")


def controls():
    before = Job.objects.count()
    with patch.object(jobs, "audit", side_effect=RuntimeError("audit offline")):
        try:
            jobs.submit(uuid4())
        except RuntimeError as exc:
            require(str(exc) == "audit offline", "unexpected submit error")
        else:
            raise RuntimeError("submission without audit")
    require(Job.objects.count() == before and OutboxEvent.objects.count() == before, "partial submit")
    with broker.channel() as ch:
        ch.basic_publish(exchange="", routing_key=broker.QUEUE, body=b"{}", mandatory=True)
    require(broker.consume_one() == "invalid", "invalid message accepted")
    with broker.channel() as ch:
        method, _, _ = ch.basic_get(broker.QUARANTINE, auto_ack=True)
        require(method is not None, "invalid message not quarantined")
    job = jobs.submit(uuid4())
    require(broker.publish_one() == "confirmed", "normal dispatch")
    require(broker.consume_one() == "done", "normal delivery")
    require(Effect.objects.filter(job_id=job).count() == 1, "missing normal receipt")
    require(not jobs.reconcile(), "completed work rescheduled")
    print("Atomic audit rollback, quarantine and normal delivery OK")


def missing_delivery():
    """Recover a confirmed message lost without any consumer effect."""
    job = jobs.submit(uuid4())
    require(broker.publish_one() == "confirmed", "missing confirmation")
    with broker.channel() as ch:
        method, _, _ = ch.basic_get(broker.QUEUE, auto_ack=True)
        require(method is not None, "expected a message")
    require(not jobs.reconcile(), "premature replay")
    with patch.object(jobs, "LEASE", timedelta(0)):
        require(jobs.reconcile(), "missing work not rescheduled")
        require(not jobs.reconcile(), "duplicate pending dispatch")
    require(broker.publish_one() == "confirmed", "replay not dispatched")
    require(broker.consume_one() == "done", "replay not completed")
    require(Effect.objects.filter(job_id=job).count() == 1, "incorrect recovery count")
    print("Missing delivery reconciled, no duplicate pending dispatch")


def main():
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(), current_user, "
                       "has_table_privilege(current_user, 'k_account', 'SELECT')")
        require(cursor.fetchone() == ("kashif_test", "kashif_test_worker", False), "unsafe probe")
    mode = sys.argv[1]
    if mode == "browser-incident":
        from operations.models import Alert
        # Independent of the real broker. The development worker never sees this test fixture.
        Alert.objects.create(cause_key="test.broker",cycle=1,opened_at=jobs.now(),
                             severity="critical",reason_code="broker_unavailable")
    elif mode == "offline":
        offline()
    elif mode == "publisher-loss":
        # Intercept the real broker frame before the publishing client observes it.
        original = pika.channel.Channel.confirm_delivery

        def interrupt(channel, ack_nack_callback, callback=None):
            def lose_confirmation(frame):
                require(isinstance(frame.method, pika.spec.Basic.Ack), "broker did not accept")
                os._exit(73)

            return original(channel, lose_confirmation, callback)

        with patch.object(pika.channel.Channel, "confirm_delivery", interrupt):
            wait_for(broker.publish_one, "confirmed")
    elif mode == "worker-loss":
        # Only this test child terminates. The consumer reaches ACK after commit.
        with patch.object(pika.adapters.blocking_connection.BlockingChannel, "basic_ack",
                          side_effect=lambda *_: os._exit(73)):
            broker.consume_one()
    elif mode == "recover":
        replay()
        fencing()
        controls()
        missing_delivery()
    else:
        raise ValueError("unknown test mode")


if __name__ == "__main__":
    main()
