"""Numeric marginals only. Never fill a missing reading or expose a partial total."""
from findings.rules import LEVELS

EXAMPLE = {
    "outcome": dict(unique=40, repeated=10, context=5, rejected=5),
    "findings": dict(severity=dict(critical=5, high=10, medium=15, low=5, info=0, unknown=0),
                     verdict=dict(pending=10, potential=5, confirmed=20, false_positive=0, inconclusive=0)),
}
MINIMUM = 5


def numeric(values, keys):
    return (isinstance(values, dict) and values.keys() == keys.keys() and
            all(type(n) is int and 0 <= n <= 9007199254740991 for n in values.values()))


def outcome(summaries):
    total = None
    for row in summaries:
        if not numeric(row, EXAMPLE["outcome"]):
            return None
        if total is None:
            total = dict.fromkeys(row, 0)
        for key, count in row.items():
            total[key] += count
    return total


def vector(resource, data):
    if resource == "outcome":
        if numeric(data, EXAMPLE[resource]):
            return [data[k] for k in EXAMPLE[resource]] + [sum(data.values())]
    elif (isinstance(data, dict) and data.keys() == EXAMPLE["findings"].keys() and
          all(numeric(data[k], keys) for k, keys in EXAMPLE["findings"].items()) and
          sum(data["severity"].values()) == sum(data["verdict"].values())):
        return [data[k][label] for k, labels in EXAMPLE["findings"].items() for label in labels
                ] + [sum(data["severity"].values())]
    return None


def small(n):
    return 0 < abs(n) < MINIMUM


def release(counts, history):
    """Suppress the entire resource, including totals, on a small cell or delta.

    Compare against every previously releasable snapshot in this engagement.
    Switching reviewer, period or selected resource cannot reset the baseline.
    """
    vectors = {k: vector(k, counts.get(k)) for k in EXAMPLE}
    hidden = {k for k, v in vectors.items() if not v or not v[-1] or any(map(small, v))}
    for old in history:
        for k, values in vectors.items():
            previous = vector(k, old.get(k))
            if previous and values and any(small(a-b) for a, b in zip(values, previous, strict=True)):
                hidden.add(k)
        # Unique observations and canonical findings need not be equal.
        previous = vector("findings", old.get("findings"))
        if previous and vectors["outcome"] and small(previous[-1]-vectors["outcome"][0]):
            hidden.add("outcome")
        previous = vector("outcome", old.get("outcome"))
        if previous and vectors["findings"] and small(previous[0]-vectors["findings"][-1]):
            hidden.add("findings")
    if all(vectors.values()) and small(vectors["outcome"][0]-vectors["findings"][-1]):
        hidden.add("outcome")
    return {k: None if k in hidden else counts[k] for k in EXAMPLE}


def snapshot(case, resources, history):
    """Reuse the exact approved readings and merged finding identities shown in Kashif."""
    from django.db.models import Count
    from findings import queries
    from evidence.readings import outcome as reading_outcome

    readings = queries.current(case).filter(source__in=("nmap","nuclei")).only("counts")
    totals = outcome(reading_outcome(row).get("outcome") for row in readings.iterator())
    severity = dict.fromkeys(LEVELS, 0)
    verdict = dict.fromkeys(queries.VERDICTS, 0)
    rows, _ = queries.candidates(case, {})
    groups = rows.order_by().values("reported","verdict").annotate(n=Count("pk"))
    for row in groups:
        severity[row["reported"] if row["reported"] in severity else "unknown"] += row["n"]
        if row["verdict"] not in verdict:
            verdict = {}
            break
        verdict[row["verdict"]] += row["n"]
    safe = release(dict(outcome=totals, findings=dict(severity=severity, verdict=verdict)), history)
    return {resource:safe[resource] for resource in resources}
