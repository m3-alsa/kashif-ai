"""Build DEV01 from owned artifacts. No database connection or external requests."""
import argparse
from collections import Counter
from html import escape as h
import json
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
REF = ROOT.parent.parent / "reference-review"
sys.path.insert(0, str(ROOT / "database"))
import build_dictionary


def read(path):
    return path.read_text(encoding="utf-8-sig")


def require(ok, why):
    if not ok:
        raise ValueError(why)


def records(name, width):
    result = {}
    for line in read(HERE / name).splitlines():
        key, *row = line.split("|")
        require(key not in result and len(row) == width - 1 and all(row), line)
        result[key] = row
    return result


def words(field):
    return [] if field == "—" else field.split()


def link(path, title):
    return f'<a href="{h(path)}"><bdi>{h(title)}</bdi></a>'


def jump(ids):
    return " ".join(link("#" + k, k) for k in ids) or "—"


def model(table):
    item = tables[table]
    return link("../database/dictionary.html#" + table, item["model"] + " · " + table)


def api_links(ids):
    return " ".join(link("../api/index.html#op=" + x, x) for x in ids) or "—"


def card(key, title, group, content):
    return (f'<article id="{key}" data-group="{group}"><h2>{link("#"+key,key)} '
            f'{h(title)}</h2>{content}</article>')


def screenshots(code, numbers):
    links = []
    for number in words(numbers):
        path = images[code[0] + number]
        require(re.fullmatch(r"[\w./-]+", path) and ".." not in path, path)
        if args.references:
            require((REF / path).is_file(), path)
        links.append(link("../../../reference-review/" + path, "لقطة " + number))
    return " ".join(links)


def check_references():
    """The optional external references remain in their original folders."""
    root = REF / "Nuclei-Control-Panel"
    source = read(root / "payload/templates/index.html")
    nav = set(re.findall(r'data-page="(\w+)"', source))
    sections = set(re.findall(r'<section id="page-(\w+)"', source))
    require(nav == sections and len(nav) == 8, "Nuclei pages changed")
    require(nav <= {row[1] for row in views.values()}, "missing page")
    require('id="loginForm"' in read(root / "payload/templates/login.html"), "login")
    require('class App(' in read(root / "nuclei_setup.py"), "desktop inventory")
    for key, (_, name, *_) in views.items():
        if key.startswith("N") and name not in nav and key not in {"N01", "N17"}:
            require(f'id="{name}"' in source or f"function {name}(" in source, name)
    inventory = json.loads(read(REF / "Zenmap-Live-Review/inventory.json"))
    require(len(inventory) == 34 and {i["file"] for i in inventory} ==
            {v.split("/", 1)[1] for k, v in images.items() if k.startswith("Z")}, "Zenmap inventory")
    require({p.name for p in (root / "docs/screenshots").glob("*.png")} ==
            {Path(v).name for k, v in images.items() if k.startswith("N")}, "Nuclei screenshots")


parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
parser.add_argument("--references", action="store_true")
args = parser.parse_args()
tasks = records("tasks.txt", 11)
views = records("views.txt", 7)
images = {k: row[0] for k, row in records("images.txt", 2).items()}
tables = build_dictionary.build()["tables"]
schema = json.loads(read(ROOT / "api/openapi.json"))
ops = [op for methods in schema["paths"].values() for op in methods.values()]
api = {x["operationId"]: x for x in ops}
events = json.loads(read(ROOT / "api/events.schema.json"))["$defs"]
require({"Subscribe", "Update", "CatchUp", "Refresh", "Revoked"} <= events.keys(), "events")
strategy = read(ROOT / "reviews/R1/R1.8-development-strategy.md")
scenarios = {}
for number, label in re.findall(r"^\| S(\d+) \| ([^|]+)\|", strategy, re.M):
    # Rebase only local review links from the source Markdown in reviews/R1.
    rendered = re.sub(r"\[([^\]]+)\]\(\.\./([\w.-]+\.md(?:#[\w-]+)?)\)",
                      lambda m: link("../reviews/" + m[2], m[1]), h(label.strip()))
    scenarios.setdefault(number, rendered)
stages = dict(re.findall(r"^\| (D\d\d) \| ([^|]+)\|", strategy, re.M))
require(len(stages) == 12 and len(tables) == 83, "stage or database drift")
require(len(api) == len(ops) == 166, "operation drift")
require(len(tasks) == 31 and len(views) == 31, "review changes in task or screen inventory")
require({k[:3] for k in tasks} == stages.keys(), "stage coverage")
require({i for row in tasks.values() for i in row[4].split()} ==
        {str(i) for i in range(1, 36)} <= scenarios.keys(), "S1–S35 coverage")
require(Counter(i for row in tasks.values() for i in words(row[6])) == Counter(api.keys()),
        "each operation must have exactly one owner")
require({k[0]+n for k, v in views.items() for n in words(v[0])} == images.keys()
        and len(images) == 41, "review coverage")
if args.references:
    check_references()

# Keep the DB01 label visible alongside the proposed earlier report migration.
phase = {k: v["stage"] for k, v in tables.items()}
require(phase["k_report"] == "D10", "revisit report exception")
phase["k_report"] = "D09"
foreign_keys = re.findall(r"ALTER TABLE (\w+) ADD CONSTRAINT (\w+) FOREIGN KEY .*?REFERENCES (\w+)",
                          read(ROOT / "database/schema.sql"))
require(len(foreign_keys) == 380, "foreign key drift")
deferred = [(a, c, b) for a, c, b in foreign_keys if phase[a] < phase[b]]
cards = []
for stage, label in stages.items():
    models = " ".join(model(k) for k, s in phase.items() if s == stage)
    later = "".join(f"<li><bdi>{c} → {b}</bdi></li>" for a, c, b in deferred if phase[b] == stage)
    content = "<p>" + (models or "لا جداول جديدة") + "</p>"
    if stage == "D09":
        content += "<p>اقتراح تقديم k_report من D10 لضمان مرجع القبول.</p>"
    if later:
        content += "<p>قيود مؤجلة من مراحل سابقة تضاف هنا</p><ul>" + later + "</ul>"
    cards.append(card(stage, label.strip(), "schema", content))

prior = set()
for key, (slug, title, owner, deps, tests, kits, primary, previews, plan, acceptance) in tasks.items():
    require(set(words(deps)) <= prior, "dependency order " + key)
    prior.add(key)
    require(set(kits.split()) <= set("ENV DB AUTH UI MQ FILE AI DOC".split()), kits)
    require(all(x in api for x in words(previews)), previews)
    contracts = [api[x] for x in words(primary)]
    tables_used = sorted({t for op in contracts for t in op["x-tables"]})
    require(all(phase[t] <= key[:3] for t in tables_used), "late table " + key)
    tags = sorted({op["x-requirement"] for op in contracts} |
                  {j for op in contracts for j in op["x-journeys"]})
    roles = sorted({r for op in contracts for r in op["x-roles"]})
    extra = {"D01.1": ["K09"], "D01.2": ["K02", "K09"], "D02.1": ["K03"],
             "D11.4": ["K09"], "D12.3": ["K09", "K10"]}
    tags.extend(extra.get(key, []))
    fields = " ".join(link("../api/events.schema.json", name) for name in
                      ("Subscribe", "Update", "CatchUp", "Refresh", "Revoked"))
    live = f"<p>عقد البث {fields}</p>" if key in {"D05.2", "D06.4", "D12.3"} else ""
    rights = "".join(f'<li><bdi>{op["operationId"]} · {", ".join(op["x-roles"])}</bdi> — '
                     f'{h(op["summary"])}</li>' for op in contracts)
    windows = [k for k, row in views.items() if key in words(row[2])]
    scenarios_html = "".join(f"<li>S{x} · {scenarios[x]}</li>" for x in tests.split())
    paths = [f"tests/integration/test_{slug}.py"]
    if owner != "Web":
        paths.append("infrastructure/" if owner == "Platform" else f"apps/server/{owner.lower()}/")
    if "UI" in kits.split():
        paths.extend([f"apps/web/src/features/{slug}/", f"tests/browser/{slug}.spec.ts"])
    cards.append(card(key, title, "tasks", f"""
<p class="meta"><bdi>{owner} · {' · '.join(tags)}</bdi> &nbsp; بعد {jump(words(deps))} · ترحيل {jump([key[:3]])}</p>
<p>{h(plan)}</p><p class="proof"><strong>اختبار القبول</strong> · {h(acceptance)}</p>
<p>عقود أساسية {api_links(words(primary))} · <bdi>{' / '.join(roles)}</bdi></p>
<p>معاينة مبكرة {api_links(words(previews))} · نوافذ مرجعية {jump(windows)}</p>
{live}<p>{link("TOOLING.md", "حزم العمل")} <bdi>{kits}</bdi></p>
<details><summary>النماذج والمسارات المقترحة واختبارات الرحلة</summary>
<p>{' '.join(model(t) for t in tables_used) or 'راجع ترحيل المرحلة أعلاه'}</p>
<code>{'<br>'.join(paths)}</code><ul>{rights}</ul><ul>{scenarios_html}</ul></details>"""))

for key, (nums, source, ids, role, title, use) in views.items():
    require(set(words(ids)) <= tasks.keys(), key)
    cards.append(card(key, title, key[0], f"""
<p class="meta">{role} · <bdi>{h(source)}</bdi> · {jump(words(ids))}</p>
<p>{h(use)}</p>{screenshots(key, nums)}"""))

html = read(HERE / "index.template").replace("<!-- cards -->", "\n".join(cards))
require(len(re.findall("<article ", html)) == len(cards), "template")
target = HERE / "index.html"
if args.check:
    require(read(target) == html, "regenerate development/index.html")
else:
    target.write_text(html, encoding="utf-8", newline="\n")
print(f"DEV01 OK | {len(tasks)} tasks | {len(ops)} operations | 35 scenarios | {len(deferred)} deferred FKs "
      f"| {len(views)} view groups | 41 images | references={args.references}")
