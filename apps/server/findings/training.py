"""Reproducible exercises using trusted bundled records only. No customer or evidence writes."""
import json
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid5

from evidence.reader import parse
from .projection_v1 import endpoint_label
from .rules import identity, LEVELS

SCENARIOS = {"normalize": (12, 0), "deduplicate": (48, 12), "partial": (8, 2)}
NAMESPACE = UUID("effd8701-06e9-405d-a1af-0ed128fdfd1d")
HOSTS = ("gateway", "portal", "mail", "intranet", "files", "api", "vpn", "billing")
LABELS = ("Unsupported operating system", "TLS certificate expired", "Content policy missing",
          "Legacy file sharing protocol", "Service version disclosed", "Outdated mail application",
          "Inconsistent transport policy", "Certificate review due", "Session lifetime exceeds policy",
          "Backup policy incomplete", "Maintenance window overdue", "Inventory tag missing")


def exercise(name):
    """One fixed in-memory case per exercise. Retain a citation for every accepted line."""
    count, duplicates = SCENARIOS[name]
    case = uuid5(NAMESPACE, name)
    inputs = []
    for i in range(count):
        host = HOSTS[i % len(HOSTS)] + ".example"
        inputs.append({"template-id": f"  demo-{i % len(LABELS):02}  ",
                       "matched-at": f" https://{host}/record/{i // len(HOSTS)} ",
                       "info": {"name": " " + LABELS[i % len(LABELS)] + " ",
                                "severity": " " + LEVELS[(i * 3 + i // 7) % 5].upper() + " "}})
    inputs.extend(inputs[:duplicates])
    if name == "partial":
        inputs.extend([{"template-id": "missing-location"}, {"matched-at": "missing-definition"}])
    lines = [json.dumps(row) for row in inputs]
    result = parse("nuclei", "\n".join(lines).encode(), {"retain_metadata":"true","invalid_lines":"partial_review"})
    items, records = {}, []
    for index, row in enumerate(result["rows"]):
        fields = row["fields"]
        key, _, _ = identity(case, fields)
        host = endpoint_label(fields["matched-at"])
        level = fields["info.severity"].lower()
        observed = datetime(2026, 12, 10, 9, tzinfo=timezone.utc) + timedelta(hours=index * 5)
        stamp = observed.isoformat().replace("+00:00", "Z")
        if key not in items:
            items[key] = dict(id=str(key), asset_id=str(uuid5(case, host)), asset_name=host,
                service_id=None, title=fields["info.name"], severity=level if level in LEVELS else "unknown",
                verdict="pending", source="nuclei", version=1, priority=None, priority_reason="Training",
                created_at=stamp, last_seen=stamp)
        items[key]["last_seen"] = stamp
        number = int(row["locator"].split()[-1])
        records.append(dict(finding_id=str(key), line=number, raw=lines[number-1],
                            normalized=json.dumps({**fields, "info.severity": level})))
    return dict(items=list(items.values()), records=records, issues=result["issues"], state=result["state"])
