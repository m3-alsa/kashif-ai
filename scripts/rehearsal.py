"""Offline S31 study. Keep each fixed, counterbalanced trial including unsuccessful ones."""
import argparse
import csv
from datetime import date
import json
import math
from pathlib import Path
from statistics import median


KEYS = ("participant", "journey", "round", "order", "sample", "method")
TEAM = ("manager_min", "analyst_min", "reviewer_min", "waiting_min", "machine_min",
        "reentries", "trace_pct", "answer_sec")
TRIALS = ("B1", "B2", "B3", "B4", "B5")
PROTOCOL = ("date", "outcome", "incident", "note", "seconds")
ENVIRONMENT = ("release", "dojo_version", "configuration", "machine", "browser", "language",
               "roles", "sample_a_sha256", "sample_b_sha256", "answer_key_sha256")


def plan(kind):
    """Six individuals for B1–5. Two trios compare total effort in a separate trial."""
    group = kind == "team"
    fields = PROTOCOL + (TEAM + ("quality",) if group else ("actions",))
    rows = []
    for i in range(2 if group else 6):
        for journey in (("team",) if group else TRIALS):
            for turn in range(1, 2 if group else 4):
                methods = ("manual" if group else "dojo", "kashif")
                if (i + turn) % 2 == 0:
                    methods = methods[::-1]
                for order, method in enumerate(methods, 1):
                    # Cross over which sample is seen first independently of method order.
                    sample = "AB"[(i // 2 + order + turn) % 2]
                    participant = ("T" if group else "P") + str(i + 1)
                    row = dict(zip(KEYS, (participant, journey, str(turn), str(order), sample, method)))
                    rows.append({**row, **dict.fromkeys(fields, "")})
    return rows


def prepare(folder):
    folder.mkdir(parents=True, exist_ok=False)
    for kind in ("journeys", "team"):
        rows = plan(kind)
        with (folder / (kind + ".csv")).open("x", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=rows[0])
            writer.writeheader()
            writer.writerows(rows)
    (folder / "environment.json").write_text(json.dumps(dict.fromkeys(ENVIRONMENT, ""), indent=2), encoding="utf8")


def load(folder, kind):
    with (folder / (kind + ".csv")).open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != list(plan(kind)[0]):
            raise ValueError(f"Unexpected columns in {kind}.csv")
        return list(reader)


def measure(row, field):
    value = float(row[field])
    if not math.isfinite(value) or value < 0 or value > 10**9:
        raise ValueError(field)
    if field in ("actions", "reentries") and not value.is_integer():
        raise ValueError(field)
    if field == "trace_pct" and value > 100:
        raise ValueError(field)
    return value


def trial(row, group):
    """Reject partial entries. No invented times or actions for non-equivalent tasks."""
    if not row["outcome"]:
        if any(v for k, v in row.items() if k not in KEYS):
            raise ValueError("missing outcome")
        return row.copy()
    date.fromisoformat(row["date"])
    if row["outcome"] not in ("success", "failed", "interrupted", "unmatched"):
        raise ValueError("outcome")
    if row["incident"] not in ("none", "disclosure", "wrong_closure", "evidence_loss", "missed_decision"):
        raise ValueError("incident")
    if (row["outcome"] != "success" or row["incident"] != "none") and not row["note"].strip():
        raise ValueError("reason required")
    data = row.copy()
    for key in ("seconds",) + (TEAM if group else ("actions",)):
        if row[key] or row["outcome"] == "success" or (key == "seconds" and row["outcome"] != "unmatched"):
            data[key] = measure(row, key)
    if group and row["outcome"] == "success":
        if row["quality"] not in ("pass", "fail"):
            raise ValueError("quality")
        data["human_min"] = sum(data[k] for k in TEAM[:3])
    return data


def p90(values):
    return sorted(values)[math.ceil(0.9 * len(values)) - 1]


def compare(pairs, key):
    """Calculate only on matched successes, with a distinct undefined zero denominator."""
    reference, current = ([p[i][key] for p in pairs] for i in (0, 1))
    baseline, product = median(reference), median(current)
    return dict(reference=baseline, kashif=product, median_delta=median(b-a for a,b in zip(reference,current)),
                saving_pct=100*(baseline-product)/baseline if baseline else None)


def summarize(rows, group):
    ref = "manual" if group else "dojo"
    result = {}
    for method in (ref, "kashif"):
        recorded = [r for r in rows if r["method"] == method and r["outcome"]]
        # A non-equivalent step is neither a completed attempt nor a failure.
        counted = [r for r in recorded if r["outcome"] != "unmatched"]
        success = sum(r["outcome"] == "success" for r in counted)
        result[method] = dict(attempts=len(counted), success=success,
                              unmatched=len(recorded)-len(counted),
                              success_rate=success/len(counted) if counted else None,
                              incidents=sum(r["incident"] != "none" for r in recorded))
    result["status"] = "incomplete" if any(r["outcome"] for r in rows) else "not_tested"
    table = {}
    for r in rows:
        table.setdefault((r["participant"],r["round"]), {})[r["method"]] = r
    pairs = [(t[ref], t["kashif"]) for t in table.values()
             if all(r["outcome"] == "success" for r in t.values())]
    result["matched"] = len(pairs)
    metrics = ("human_min", *TEAM, "seconds") if group else ("seconds", "actions")
    result["participants"] = {}
    for person in sorted({r["participant"] for r in rows}):
        personal = [p for p in pairs if p[0]["participant"] == person]
        if personal:
            result["participants"][person] = {key:compare(personal,key) for key in metrics}
    if pairs:
        for key in metrics:
            result[key] = compare(pairs,key)
        result["p90_seconds"] = [p90([p[i]["seconds"] for p in pairs]) for i in (0,1)]
        for turn in ("1", "3") if not group else ("1",):
            sample = [p for p in pairs if p[0]["round"] == turn]
            if sample:
                result["round_"+turn] = {key: compare(sample,key) for key in metrics}
    if result["kashif"]["incidents"]:
        result["status"] = "unsafe"
    elif any(r["outcome"] == "unmatched" for r in rows):
        result["status"] = "not_comparable"
    elif not all(r["outcome"] for r in rows):
        pass
    elif group and len(pairs) != len(table):
        result["status"] = "incomplete"
    elif not pairs:
        result["status"] = "no_matched_success"
    elif group:
        saved = result["human_min"]["saving_pct"]
        safe = all(b["quality"] == "pass" and b["trace_pct"] >= a["trace_pct"] for a,b in pairs)
        result["status"] = "threshold_met" if safe and saved is not None and saved >= 20 else "threshold_missed"
    else:
        time, actions = result["seconds"], result["actions"]
        slow, latest = result["p90_seconds"]
        ok = (result["kashif"]["success"] >= result[ref]["success"] and latest <= slow * 1.1
              and any(m["saving_pct"] is not None and m["saving_pct"] >= 20 for m in (time,actions))
              and all(m["kashif"] <= m["reference"] * 1.1 for m in (time,actions)))
        result["status"] = "threshold_met" if ok else "threshold_missed"
    return result


def evaluate(rows):
    group = bool(rows and rows[0]["journey"] == "team")
    def identity(r):
        return tuple(r[k] for k in KEYS)
    expected = plan("team" if group else "journeys")
    if sorted(map(identity,rows)) != sorted(map(identity,expected)):
        raise ValueError("Missing, duplicate or modified trial identifiers")
    trials = []
    for line, row in enumerate(rows, 2):
        try:
            if set(row) != set(expected[0]) or any(v is None for v in row.values()):
                raise ValueError("column count")
            trials.append(trial(row,group))
        except ValueError as error:
            raise ValueError(f"CSV row {line}: {error}") from error
    return {key:summarize([t for t in trials if t["journey"] == key],group)
            for key in (("team",) if group else TRIALS)}


def report(folder):
    env = json.loads((folder / "environment.json").read_text(encoding="utf8"))
    journeys, team = load(folder,"journeys"), load(folder,"team")
    if any(row["outcome"] for row in journeys + team):
        for field in ENVIRONMENT:
            if field == "dojo_version" and not any(r["outcome"] for r in journeys):
                continue
            value = env.get(field)
            if not isinstance(value,str) or not value.strip():
                raise ValueError(f"Missing environment field {field}")
            if field.endswith("_sha256") and (len(value)!=64 or set(value.lower())-set("0123456789abcdef")):
                raise ValueError(f"Invalid digest in {field}")
        if env["sample_a_sha256"].lower() == env["sample_b_sha256"].lower():
            raise ValueError("Use two distinct equivalent samples")
    return dict(environment=env, journeys=evaluate(journeys), effort=evaluate(team)["team"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare","report"))
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    if args.action == "prepare":
        prepare(args.folder)
    else:
        print(json.dumps(report(args.folder), indent=2, allow_nan=False))
