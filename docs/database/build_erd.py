"""Build DB02 from DB01. No network, application settings or database connection."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

import build_dictionary

ROOT = Path(__file__).resolve().parent
# Reading order follows the workflow. Layout is manual. Edges, columns and keys are not.
LAYOUT = {
    "Access": [
        "client engagement assignment active_session",
        "authorization scope_version account view_preference",
        "request_record decision_context",
    ],
    "Workflow": [
        "dependency operation task workflow_decision",
        "attempt job job_lease effect",
        "job_event outbox_event publish_attempt",
    ],
    "Evidence": [
        "working_copy receipt batch integrity_check",
        "output operation_input reading_context application_decision",
        "reader_profile profile_version reading observation",
        "- - reading_issue",
    ],
    "Findings": [
        "relation_source asset_relation asset asset_source",
        "match_decision finding service batch_comparison",
        "finding_decision occurrence field_source",
    ],
    "Knowledge": [
        "dictionary_proposal dictionary_entry dictionary_version",
        "knowledge_row knowledge_batch reference_revision enrichment",
    ],
    "Remediation": [
        "deadline_policy followup_cycle followup_assignment due_change",
        "risk_acceptance verification return_decision",
    ],
    "Reviews": [
        "working_draft draft_version snapshot snapshot_item",
        "report review_decision review_note recommendation",
        "report_version report_correction suggestion_request suggestion_item",
        "delivery",
    ],
    "Operations": [
        "component health_measurement audit_event",
        "alert notification backup_schedule manifest_item",
        "restore_check restore_attempt backup_bundle backup_attempt",
    ],
}
LABELS = ["التفويض والإسناد", "سير العمل", "الأدلة والقراءات", "الأصول والنتائج",
          "القاموس والمعرفة", "المتابعة والمعالجة", "المراجعة والتقارير", "التشغيل والاستعادة"]
COLORS = ["#00756a", "#2254a4", "#086888", "#a54544", "#905812", "#674599", "#374574", "#3c6050"]
W, HEAD, ROW, GAP, MARGIN = 544, 58, 27, 116, 78


def enrich(tables):
    """Compute individual key flags without implying single-column uniqueness for a tuple."""
    edges = []
    for name, t in tables.items():
        unique = [r.split(" UNIQUE (")[1][:-1].split(", ") for r in t["rules"] if " UNIQUE (" in r]
        t["keys"] = unique
        t["out"], t["inc"] = [], []
        t["cols"] = []
        for field, spec in t["fields"].items():
            fk = next((f for f in t["links"] if f[1] == field), None)
            t["cols"].append(dict(n=field, type=spec.split()[0], pk=field == "id", uk=[field] in unique,
                                  fk=fk[2] if fk else "", null="NOT NULL" not in spec and field != "id"))
        for label, left, dst, right in t["links"]:
            a, b = left.split(", "), right.split(", ")
            if len(a) != len(b) or not all(t["fields"][p].split()[0] == tables[dst]["fields"][q].split()[0]
                                           for p, q in zip(a, b)):
                raise ValueError(label)
            single = any(set(u) <= set(a) for u in unique) or "id" in a
            # One decision per draft also implies at most one per snapshot through the composite FK.
            if name == "k_review_decision" and dst == "k_snapshot":
                single = True
            opt = any(c["null"] for c in t["cols"] if c["n"] in a)
            inverse = "1" if name == "k_snapshot" and dst == "k_draft_version" else ("0..1" if single else "0..N")
            edge = dict(i=len(edges), label=label, src=name, dest=dst, a=a, b=b, parent="0..1" if opt else "1",
                        children=inverse, cross=t["area"] != tables[dst]["area"], multi=len(a) > 1)
            edges.append(edge)
            t["out"].append(edge["i"])
    for edge in edges:
        tables[edge["dest"]]["inc"].append(edge["i"])
    if len(set(e["label"] for e in edges)) != len(edges):
        raise ValueError("Non-unique FK identifier")
    return edges


def geometry(rows, tables, edges):
    """Route one edge per FK field. Composite guards travel with the leading FK."""
    cards, paths = {}, []
    y = MARGIN
    for row, line in enumerate(rows):
        h = 0
        for col, name in enumerate(line.split()):
            if name == "-":
                continue
            key = "k_" + name
            height = HEAD + ROW * len(tables[key]["cols"]) + 8
            cards[key] = dict(x=MARGIN + col * (W + GAP), y=y, h=height, row=row, col=col)
            h = max(h, height)
        y += h + GAP
    end_y = y - GAP + MARGIN
    lanes = Counter()
    targets = Counter()
    for e in edges:
        if e["src"] not in cards or e["dest"] not in cards or e["multi"]:
            continue
        a, b = cards[e["src"]], cards[e["dest"]]
        side = 1 if a["col"] <= b["col"] else -1
        other = side if a["col"] == b["col"] else -side
        x1 = a["x"] + (W if side == 1 else 0)
        x2 = b["x"] + (W if other == 1 else 0)
        offset = list(tables[e["src"]]["fields"]).index(e["a"][0])
        y1 = a["y"] + HEAD + (offset + .5) * ROW
        target = (e["dest"], other)
        y2 = b["y"] + 10 + (targets[target] % 9) * 5
        targets[target] += 1

        def lane(x, direction):
            key = (x, direction)
            shift = 15 + (lanes[key] % 7) * 5
            lanes[key] += 1
            return x + direction * shift

        s, t = lane(x1, side), lane(x2, other)
        points = [(x1, y1), (s, y1)]
        if a["col"] == b["col"]:
            points += [(s, y2)]
        elif abs(a["col"] - b["col"]) == 1:
            points += [(s, y2)]
        else:
            line = b["y"] if b["row"] >= a["row"] else a["y"]
            key = (line, "track")
            track = line - 16 - (lanes[key] % 9) * 6
            lanes[key] += 1
            points += [(s, track), (t, track), (t, y2)]
        points.append((x2, y2))
        for (sx, sy), (tx, ty) in zip(points, points[1:]):
            for c in cards.values():
                if (min(sx, tx) < c["x"] + W and max(sx, tx) > c["x"] and
                        min(sy, ty) < c["y"] + c["h"] and max(sy, ty) > c["y"]):
                    raise ValueError("Connector enters a table: " + e["label"])
        paths.append([e["i"], points])
    return dict(cards=cards, paths=paths, width=max(c["x"] for c in cards.values())+W+MARGIN, height=end_y)


def make():
    db = build_dictionary.build()
    tables = db["tables"]
    edges = enrich(tables)
    groups = {}
    for i, (area, rows) in enumerate(LAYOUT.items()):
        group = geometry(rows, tables, edges)
        names = [k for k, v in tables.items() if v["area"] == area]
        if set(group["cards"]) != set(names) or len(names) != sum(n != "-" for r in rows for n in r.split()):
            raise ValueError("Check layout: " + area)
        groups[area] = dict(**group, title=LABELS[i], color=COLORS[i], code=f"{i+1:02}",
                            fk=sum(len(tables[n]["out"]) for n in names),
                            fields=sum(len(tables[n]["cols"]) for n in names))
    represented = {j for group in groups.values() for j, _ in group["paths"]}
    if represented != {e["i"] for e in edges if not (e["multi"] or e["cross"])}:
        raise ValueError("A local relationship was omitted")
    for e in edges:
        if e["multi"] and not any(s["src"] == e["src"] and s["a"] == e["a"][:1] and s["dest"] == e["dest"]
                                   for s in edges):
            raise ValueError("Unanchored compound key " + e["label"])
    if set(groups) != {v["area"] for v in tables.values()}:
        raise ValueError("Unknown module")
    for t in tables.values():
        for key in ("links", "orm", "fields"):
            del t[key]
    print("DB02", len(groups), "modules,", len(represented), "internal and",
          sum(e["cross"] and not e["multi"] for e in edges), "external field links,",
          sum(e["multi"] for e in edges), "compound constraints")
    return dict(**db, groups=groups, edges=edges, width=W, head=HEAD, row=ROW)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    payload = json.dumps(make(), ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    text = (ROOT / "erd.template").read_text(encoding="utf-8").replace("__PAYLOAD__", payload)
    output = ROOT / "erd.html"
    if args.check:
        if not output.exists() or output.read_text(encoding="utf-8") != text:
            raise SystemExit("DB02 is stale. Run python build_erd.py")
    else:
        output.write_text(text, encoding="utf-8", newline="\n")
