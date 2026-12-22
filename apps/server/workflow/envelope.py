"""Versioned references for the foundation queue."""
import json

from uuid import UUID

QUEUE = "kashif.foundation.v1"
VERSION = 1


def encode(job_id):
    """Only send a reference. RabbitMQ's message_id carries the outbox identity."""
    return json.dumps({"version": VERSION, "job": str(job_id)}).encode("ascii")


def decode(body, message_id):
    """Reject malformed deliveries before any database access."""
    if len(body) > 256 or not isinstance(message_id, str) or len(message_id) != 36:
        raise ValueError("Invalid envelope size or message id")
    pairs = json.loads(body.decode("ascii"), object_pairs_hook=tuple)
    if not isinstance(pairs, tuple) or len(pairs) != 2:
        raise ValueError("Expected two fields")
    data = dict(pairs)
    if (set(data) != {"version", "job"} or type(data["version"]) is not int
            or data["version"] != VERSION or not isinstance(data["job"], str)):
        raise ValueError("Unsupported envelope")
    job, message = UUID(data["job"]), UUID(message_id)
    if str(job) != data["job"] or str(message) != message_id:
        raise ValueError("Expected canonical UUIDs")
    return job, message
