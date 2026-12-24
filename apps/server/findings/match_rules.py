"""Rules for D08.1. Endpoint equality alone never merges two findings."""
from hashlib import sha256
from urllib.parse import urlsplit


def endpoint_key(value):
    """Only a full, credential-free endpoint qualifies as a shared asset anchor."""
    try:
        url = urlsplit(value)
        if (url.scheme in ("http", "https") and url.hostname and url.username is None
                and url.port != 0 and not any(c.isspace() for c in value)):
            return sha256(value.encode()).hexdigest()
    except ValueError:
        pass
    return None


def transition(action, left, right, links, previous):
    """Roots own sets of leaves. No chain, cycle or implicit reassignment is permitted."""
    if left == right or left in links or right in links.values() or links.get(right, left) != left:
        raise ValueError
    linked = links.get(right) == left
    if action == "undo":
        if (not previous or previous.action == "undo" or previous.left_finding_id != left
                or previous.right_finding_id != right):
            raise ValueError
        return previous.before_values["linked"]
    if previous or (action == "separate") != linked or action not in {"merge", "reject", "separate"}:
        raise ValueError
    return action == "merge"
