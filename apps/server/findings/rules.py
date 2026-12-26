"""D07.2 v1. Pure rules shared with the historical migration. Freeze on release."""
import json
from hashlib import sha256
from uuid import UUID, uuid5

NAMESPACE = UUID("873f550c-727c-49a5-bd40-bc61187bbd12")
LEVELS = ("critical", "high", "medium", "low", "info", "unknown")


def identity(case, fields):
    """Do not coalesce by title, IP or template alone, or copy sensitive URL parameters."""
    definition = fields["template-id"]
    location = sha256(fields["matched-at"].encode()).hexdigest()
    key = json.dumps([str(case), "nuclei", definition, location])
    return uuid5(NAMESPACE, key), definition if len(definition) <= 160 else sha256(definition.encode()).hexdigest(), location


def compare(left, right, before, after, ready):
    """Only complete, equivalent, ordered windows support claims about missing items."""
    a, b = set(left.coverage["items"]), set(right.coverage["items"])
    end = left.observed_until or left.observed_at
    if not end or not right.observed_at or end >= right.observed_at:
        scope, reason = "incompatible", "Observation windows are missing, overlap or are out of order."
    elif left.source != right.source or not a.intersection(b):
        scope, reason = "incompatible", "Sources differ or the declared coverage does not overlap."
    elif not ready or a != b or left.completeness != "complete" or right.completeness != "complete":
        scope, reason = "partial", "Coverage, applied files or reader versions differ or are incomplete."
    else:
        scope, reason = "full", "Equivalent declared coverage and complete readings. Absence requires verification."
    return dict(scope=scope, rationale=reason, persistent=sorted(before & after),
                added=sorted(after - before) if scope == "full" else [],
                absent=sorted(before - after) if scope == "full" else [])
