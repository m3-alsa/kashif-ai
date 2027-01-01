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


def service_basis(host, service, result, inventory, report):
    """Only compare explicit saved facts. Never infer network transport or resolve a name."""
    if not inventory.coverage["items"] or set(inventory.coverage["items"]) != set(report.coverage["items"]):
        return "coverage"
    if inventory.observed_at is None or report.observed_at is None or (
            max(inventory.observed_at, report.observed_at) >
            min(inventory.observed_until or inventory.observed_at, report.observed_until or report.observed_at)):
        return "time"
    if not service or service["state"] != "open" or not result.get("port") or (
            int(service["port"]) != int(result["port"])):
        return "port"
    if not result.get("transport") or result["transport"] != service["protocol"].lower():
        return "transport"
    addresses = {v for k,v in host.items() if k=="address" or k.startswith("address.")}
    names = {v.casefold().rstrip(".") for k,v in host.items() if k=="hostname" or k.startswith("hostname.")}
    ip = result.get("ip")
    if ip not in addresses:
        return "address"
    location = result["matched-at"]
    try:
        url = urlsplit(location if "://" in location else "//"+location)
        if not url.hostname or url.username is not None or url.port not in (None,int(result["port"])):
            return "endpoint"
        if url.hostname != ip and url.hostname.casefold().rstrip(".") not in names:
            return "endpoint"
        if url.hostname == ip and len(names) > 1:
            return "ambiguous"
    except ValueError:
        return "endpoint"
    return "eligible"
