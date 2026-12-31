"""RabbitMQ transport for the one synthetic reference contract."""
from contextlib import contextmanager
import os
from uuid import uuid4

import pika
from pika.adapters.utils.connection_workflow import AMQPConnectorStackTimeout

from operations.records import measure
from . import jobs, outbox
from .envelope import QUEUE, decode, encode

QUARANTINE = QUEUE + ".rejected"
# Pika raises a distinct exception if TCP opens but the AMQP handshake stalls.
TRANSPORT_ERRORS = (pika.exceptions.AMQPError, AMQPConnectorStackTimeout, OSError)


@contextmanager
def channel(queue=QUEUE):
    """Keep the broker loopback-only. Never put credentials into connection URLs."""
    params = pika.ConnectionParameters(
        host="broker" if os.getenv("KASHIF_ENV") == "desktop" else "127.0.0.1", port=int(os.environ["KASHIF_MQ_PORT"]),
        credentials=pika.PlainCredentials("foundation", os.environ["KASHIF_MQ_PASSWORD"]),
        connection_attempts=1, socket_timeout=3, stack_timeout=6,
        blocked_connection_timeout=5, heartbeat=15,
    )
    connection = pika.BlockingConnection(params)
    try:
        ch = connection.channel()
        ch.queue_declare(queue=queue+".rejected", durable=True)
        ch.queue_declare(queue=queue, durable=True, arguments={
            "x-dead-letter-exchange": "", "x-dead-letter-routing-key": queue+".rejected",
        })
        ch.confirm_delivery()
        yield ch
    finally:
        if connection.is_open:
            connection.close()


def probe():
    """Sample actual AMQP topology availability, independent from database readiness."""
    try:
        with channel():
            pass
    except TRANSPORT_ERRORS:
        measure("unavailable", jobs.now())
        return "unavailable"
    measure("ready", jobs.now(), os.environ.get("KASHIF_MQ_RELEASE", "unknown"))
    return "ready"


def send(ch, row):
    """Mandatory routing and publisher confirms keep unroutable data pending."""
    ch.basic_publish(
        exchange="", routing_key=row.topic, mandatory=True, body=encode(row.job_id),
        properties=pika.BasicProperties(delivery_mode=2, content_type="application/json",
                                        message_id=str(row.message_id)),
    )


def publish_one():
    """Record a negative response separately from a lost confirmation."""
    attempt = outbox.reserve()
    if not attempt:
        return "idle"
    try:
        with channel() as ch:
            send(ch, attempt.outbox)
    except (pika.exceptions.NackError, pika.exceptions.UnroutableError):
        outbox.record(attempt, "failed")
        return "failed"
    except TRANSPORT_ERRORS:
        # Delivery is ambiguous. Retry the same message id when the hold expires.
        return "unknown"
    outbox.record(attempt, "confirmed")
    return "confirmed"


def process(body, properties, worker):
    """The caller must leave the delivery unacknowledged on database failure."""
    try:
        job, message = decode(body, properties.message_id)
    except ValueError:
        return "invalid"
    state, grant = jobs.claim(job, message, worker)
    if state == "leased":
        try:
            jobs.finish(grant)
        except jobs.StaleLease:
            return "busy"
        return "done"
    return state


def consume_one(worker=None):
    """An early busy delivery is retried. Invalid references go to quarantine."""
    with channel() as ch:
        method, properties, body = ch.basic_get(QUEUE, auto_ack=False)
        if not method:
            return "idle"
        state = process(body, properties, worker or uuid4())
        if state in ("done", "duplicate"):
            ch.basic_ack(method.delivery_tag)
        else:
            ch.basic_reject(method.delivery_tag, requeue=state == "busy")
        return state
