"""Build the offline DB01 index from the project's restricted DDL layout (Python 3.12)."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DDL = (ROOT / "schema.sql").read_text(encoding="utf-8")
MODEL = r"^-- @table (\w+) (\w+) (D\d+) (\S+) (\w+)\n-- ([^\n]+)\nCREATE TABLE (k_\w+) \(\n([\s\S]+?)\n\);"
FK = r"^ALTER TABLE (\w+) ADD CONSTRAINT (\w+) FOREIGN KEY \(([^)]+)\) REFERENCES (\w+) \(([^)]+)\) ON DELETE NO ACTION;"
INDEX = r"^CREATE (UNIQUE )?INDEX (\w+) ON (\w+) (.+);$"
TRIGGER = r"^CREATE (?:CONSTRAINT )?TRIGGER (\w+) [^\n]* ON (k_\w+)\b"
TYPES = {
    "uuid": "UUIDField", "bigint": "BigIntegerField", "integer": "IntegerField",
    "timestamptz": "DateTimeField", "boolean": "BooleanField", "time": "TimeField",
    "date": "DateField", "text": "TextField", "jsonb": "JSONField",
    "numeric(12,4)": "DecimalField(12, 4)",
}


def field_model(name, sql, refs, unique):
    """Show the ORM attribute, including Django's implicit _id suffix."""
    kind = sql.split()[0]
    if name in refs:
        rel = "OneToOneField" if name in unique else "ForeignKey"
        return name.removesuffix("_id"), f"{rel}({refs[name]})"
    if kind.startswith("varchar("):
        return name, f"CharField({kind[8:-1]})"
    return name, TYPES[kind]


def build():
    tables = {}
    for match in re.finditer(MODEL, DDL, re.M):
        area, model, stage, page, access, note, name, body = match.groups()
        if name in tables:
            raise ValueError(name)
        cols, rules = {}, []
        for line in body.splitlines():
            key, value = line.strip().removesuffix(",").split(" ", 1)
            if key == "CONSTRAINT":
                rules.append(value)
            else:
                cols[key] = value
        if "PRIMARY KEY" not in cols["id"]:
            raise ValueError(name)
        tables[name] = dict(area=area, model=model, stage=stage, page=page,
                            note=note, immutable=access == "append", fields=cols,
                            rules=rules, links=[], indexes=[], triggers=[],
                            line=DDL.count("\n", 0, match.start())+3)
    for src, label, left, dst, right in re.findall(FK, DDL, re.M):
        for table, fields in ((src, left), (dst, right)):
            if set(fields.split(", ")) - tables[table]["fields"].keys():
                raise ValueError(label)
        tables[src]["links"].append([label, left, dst, right])
    for unique, name, table, expression in re.findall(INDEX, DDL, re.M):
        if len(name) > 30:
            raise ValueError(name)
        tables[table]["indexes"].append(name + " " + unique + expression)
    for name, table in re.findall(TRIGGER, DDL, re.M):
        tables[table]["triggers"].append(name)
    for t in tables.values():
        if "version" in t["fields"]:
            t["triggers"].append("k_version_step")
        unique = {r.split(" UNIQUE (")[1][:-1] for r in t["rules"] if " UNIQUE (" in r}
        refs = {left: tables[dst]["area"].lower()+"."+tables[dst]["model"]
                for _, left, dst, _ in t["links"] if "," not in left}
        t["orm"] = {n: field_model(n, s, refs, unique) for n, s in t["fields"].items()}
    # Two atlas views can show the same entities. Count parallel edges separately.
    edges = Counter()
    for filename in ("work-evidence-erd.mmd", "finding-review-erd.mmd"):
        for line in (ROOT.parent / "diagrams" / filename).read_text(encoding="utf-8").splitlines():
            if " : " in line:
                parent, _, child = line.lower().split()[:3]
                edges["k_"+parent, "k_"+child] += 1
    for (parent, child), count in edges.items():
        # The unique nullable FK on the decision is the owning side of the optional 1:1.
        if (parent, child) == ("k_return_decision", "k_followup_cycle"):
            if not any(r.endswith(" UNIQUE (new_cycle_id)") for r in tables[parent]["rules"]):
                raise ValueError("Return must open at most one new cycle")
            parent, child = child, parent
        if sum(dst == parent and "," not in left for _, left, dst, _ in tables[child]["links"]) < count:
            raise ValueError(f"Missing ER edge {parent} -> {child}")
    counts = dict(tables=len(tables), fields=sum(len(t["fields"]) for t in tables.values()),
                  fk=sum(len(t["links"]) for t in tables.values()),
                  indexes=sum(len(t["indexes"]) for t in tables.values()),
                  rules=sum(len(t["rules"]) for t in tables.values()), edges=edges.total())
    for token, key in (("CREATE TABLE ", "tables"), (" FOREIGN KEY (", "fk"),
                       ("INDEX k_", "indexes"), ("    CONSTRAINT ", "rules")):
        if DDL.count(token) != counts[key]:
            raise ValueError(f"Parser did not cover all {key}")
    print(counts)
    return {"tables": tables, "stats": counts, "digest": hashlib.sha256(DDL.encode()).hexdigest()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    data = json.dumps(build(), ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    view = (ROOT / "dictionary.template").read_text(encoding="utf-8").replace("__PAYLOAD__", data)
    target = ROOT / "dictionary.html"
    if args.check:
        if not target.exists() or target.read_text(encoding="utf-8") != view:
            raise SystemExit("Stale dictionary. Run python build_dictionary.py")
    else:
        target.write_text(view, encoding="utf-8", newline="\n")
