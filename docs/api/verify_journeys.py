"""API02 design review. The handoff graph is checked against emitted OpenAPI, never a live target."""
from collections import Counter
from pathlib import Path
import json
from uuid import UUID
from jsonschema import Draft202012Validator, FormatChecker

import build

ROOT = Path(__file__).resolve().parent
doc = json.loads((ROOT/"openapi.json").read_text(encoding="utf-8"))
components = doc["components"]
schemas = components["schemas"]
ops = {o["operationId"]:o for actions in doc["paths"].values() for o in actions.values()}


def require(ok, reason):
    if not ok:
        raise AssertionError(reason)


def walk(node, fields):
    """Project one present value, unwrapping page items, optional nulls and references."""
    while True:
        if "$ref" in node:
            node = schemas[node["$ref"].split("/")[-1]]
        elif "anyOf" in node and "properties" not in node:
            choices = [x for x in node["anyOf"] if x.get("type")!="null"]
            require(len(choices)==1, node)
            node = choices[0]
        elif not fields:
            return node
        elif node.get("type")=="array":
            node = node["items"]
        else:
            node = node["properties"][fields.pop(0)]


def resolve(expr, incoming):
    action, *fields = expr.split(".")
    op = ops[action]
    if incoming and fields[0].startswith("@"):
        return next(p["schema"] for p in op["parameters"] if p["name"]==fields[0][1:])
    side = op["requestBody"] if incoming else next(v for k,v in op["responses"].items() if k.startswith("2"))
    return walk(next(iter(side["content"].values()))["schema"],fields)


def handoffs():
    """Match names, types, UUID formats and ranges. Do not infer authorization from a match."""
    groups = Counter()
    coverage = set()
    for flow, role, screen, actions, condition in build.journeys():
        require(condition and screen, flow)
        for action in actions:
            require(flow in ops[action]["x-journeys"] and role in ops[action]["x-roles"],action)
            coverage.add(action)
    require(coverage==set(ops),coverage^set(ops))
    for line in (ROOT/"handoffs.txt").read_text(encoding="utf-8").splitlines():
        if line.startswith("#") or not line.strip():
            continue
        flow, source, dest = line.split()
        left, right = resolve(source,False),resolve(dest,True)
        require(flow in ops[dest.split(".")[0]]["x-journeys"] or
                flow in ops[source.split(".")[0]]["x-journeys"],line)
        for key in ("type","format","pattern","maxLength","items"):
            require(left.get(key)==right.get(key), (line,key,left,right))
        for key in ("minimum","minItems"):
            require(left.get(key,0)>=right.get(key,0),line)
        groups[flow]+=1
    require(set(groups)=={f"J{i}" for i in range(1,9)},groups)
    print("UI checkpoints", len(list(build.journeys())), "links",sum(groups.values()), dict(sorted(groups.items())))


def examples():
    """Pass data through adjacent contracts using three separate, synthetic cases."""
    counts = Counter()
    def test(name, data, good=True):
        rule = {**schemas[name],"components":components}
        errors = list(Draft202012Validator(rule,format_checker=FormatChecker()).iter_errors(data))
        require((not errors)==good,(name,good,errors[:1]))
        counts["accepted" if good else "rejected"]+=1
        return data

    def u(n):
        return str(UUID(int=n))

    stamp="2026-12-22T00:00:00Z"
    digest="a"*64
    # J1 and J6. A grant for assessment must never be offered for delivery.
    grant = dict(id=u(1),contract_ref="agreement",revision=1,purpose="delivery",starts_at=stamp,
                 ends_at="2027-01-01T00:00:00Z",revoked_at=None,recipient_ref="R",version=1)
    test("Grant", {**grant,"ends_at":None},False)
    test("Grant", {**grant,"purpose":"assessment"},False)
    preview = test("DeliveryPreview",dict(report_version_id=u(2),sha256=digest,grants=[grant]))
    for change in (dict(revoked_at=stamp),dict(purpose="assessment",recipient_ref=None)):
        test("DeliveryPreview",{**preview,"grants":[{**grant,**change}]},False)
    test("DeliveryInput",dict(authorization_id=grant["id"],recipient_ref=grant["recipient_ref"],
          report_version_id=preview["report_version_id"],sha256=preview["sha256"],
          requested_at=stamp,available_at=stamp,received_at=stamp,receipt_ref="stub"))

    # E07. A draft accepts partial rows, but confirmation needs one pin per eligible row.
    pins = [dict(operation_id=u(i),operation_version=1,profile_version_id=u(50+int(i==5)),
                 profile_revision=2,receipt_ids=[u(10+i)]) for i in (3,4,5)]
    preflight = test("Preflight",dict(task_id=u(7),version=3,pins=pins,issues=[],policy_effect="wait"))
    test("Confirmation",dict(pins=preflight["pins"]))
    blocked={**preflight,"pins":None,"issues":[dict(code="disabled",path="/rows/1",message="unavailable")]}
    test("Preflight",blocked)
    test("Preflight",{**blocked,"pins":pins},False)
    test("Preflight",{**blocked,"issues":[]},False)
    test("Confirmation",dict(pins=blocked["pins"]),False)
    test("Progress",dict(done=40,total=80,unit="rows",percent=50))
    test("Progress",dict(done=None,total=None,unit=None,percent=None))
    test("Progress",dict(done=40,total=80,unit=None,percent=50),False)
    test("Progress",dict(done=0,total=0,unit="rows",percent=100),False)
    test("Confirmation",dict(pins=[]),False)
    window = dict(engagement_id=u(7),period_id=u(70),operation_id=u(3),tab="outputs")
    test("Window",window,False)
    test("Window",{**window,"output_id":u(23)},False)
    layout = test("LayoutInput",dict(columns=["source"],widths=[160],density="compact",theme="dark",
        pinned=[{**window,"operation_id":p["operation_id"],"attempt_id":u(30+i),"output_id":u(40+i)}
                for i,p in enumerate(pins[:2])]))
    test("Layout",{**layout,"version":2})
    test("Window",{**layout["pinned"][0],"tab":"findings"},False)
    test("Summary",dict(rows=6,unique_findings=4,confirmed=3,partial=False))
    test("ImportRow",dict(ordinal=100,external_key="test",disposition="reject",diff=[],reason=None),False)
    # E08. Administrative availability and measurement freshness can differ.
    test("ReaderHealth",dict(active=False,readiness="ready",stale=True,measured_at=stamp,current_release="3"))
    test("InputSpec",dict(roles=["main"],required_fields=[],max_bytes=0,options=[]),False)
    # E09. Keep the two evidence sources independent of snapshot and decision.
    sources=[dict(field="title",observation_id=u(i),reading_id=u(i+1),receipt_id=u(i+2),
                  input_id=None,job_id=u(i+3),attempt_id=None,attempt_number=None,batch_id=u(9),
                  locator="row 1") for i in (100,200)]
    occurrence=test("Occurrence",dict(id=u(17),batch_id=u(9),observed_at=stamp,sources=sources))
    test("FrozenItem",dict(item_id=u(21),occurrence_id=occurrence["id"],title="F-17",evidence=sources,values=[]))
    finding=dict(id=u(17),asset_id=u(12),service_id=None,title="F-17",severity="high",verdict="confirmed",
                 version=1,priority=3,priority_reason="policy")
    test("Finding",finding)
    for delta in (dict(priority=0),dict(priority=6),dict(verdict="potential"),dict(severity="unknown")):
        test("Finding",{**finding,**delta},False)
    test("Finding",{**finding,"severity":"unknown","priority":None})
    asset=dict(id=u(12),kind="host",display_name="E09",version=1,criticality=4,last_seen=stamp,criticality_basis="owner")
    test("Asset",asset)
    test("Asset",{**asset,"criticality_basis":None},False)
    test("Asset",{**asset,"criticality":"4"},False)
    history=test("Import",dict(id=u(55),version=1,sha256=digest,state="preview",total=100,
                               filename="review.csv",columns=["cveID"],reversed_count=None,
                               source="KEV",source_release="v1",created_at=stamp,
                               additions=60,updates=20,duplicates=15,rejected=5))
    test("ImportDecision",dict(sha256=history["sha256"],action="apply",reason="preview approved"))
    for number, accepted in [(1,False),(2,True)]:
        sub=test("Submission",dict(id=u(60+number),number=number,snapshot_id=u(80+number),
                 sha256=digest,submitted_at=stamp,state="submitted"))
        reason={} if accepted else {"reason":"missing citation"}
        test("Review",dict(snapshot_id=sub["snapshot_id"],accepted=accepted,**reason))
        decision=dict(id=u(90+number),accepted=accepted,report_id=u(99) if accepted else None,
                      notes=[],reason=reason.get("reason"))
        test("Decision",decision)
        test("Decision",{**decision,"accepted":not accepted},False)
    test("Replacement",dict(previous_id=u(2),report_version=1,template_release="1",preview_digest=digest))
    # J7 and J8. A closed cycle and an isolated restoration are separate from the archive.
    test("CycleAssignment",dict(id=u(997),role="owner",account_id=u(9),starts_at=stamp,ends_at=None,
                                permissions=["submit"],version=1))
    test("Verification",dict(proof_id=u(3),proof_version=1,receipt_id=u(4),outcome="verified",reason="match"))
    test("Backup",dict(id=u(77),state="failed",job_id=u(78),version=2,bundle_id=u(79)),False)
    good=test("Backup",dict(id=u(77),state="verified",job_id=u(78),version=2,bundle_id=u(79)))
    test("Backup",{**good,"bundle_id":None},False)
    test("RestoreAccepted",dict(state="queued",job_id=u(85)),False)
    test("RestoreAccepted",dict(state="queued",job_id=u(85),restore_id=u(86)))
    test("CleanupRequest",dict(confirmed=False,digest=digest,reason="old copies"),False)
    print("API02 schema examples",dict(counts))


def decisions():
    """Reference rules for stateful cases that isolated JSON documents cannot express."""
    def replay(period, current, authorized, same_key, same_body, expected, live):
        if not authorized or period != current:
            return "not_found"
        if same_key:
            return "replay" if same_body else "key_conflict"
        return "commit" if expected == live else "version_conflict"

    for args,expected in [
        ((1,1,True,False,True,3,3),"commit"),
        ((1,1,True,True,True,3,4),"replay"),
        ((1,1,True,True,False,3,4),"key_conflict"),
        ((1,2,True,True,True,3,4),"not_found"),
        ((1,1,False,True,True,3,4),"not_found"),
        ((1,1,True,False,True,3,4),"version_conflict")]:
        require(replay(*args)==expected,expected)

    def ordered(rows):
        return sorted(rows, key=lambda pair:(-pair[0],pair[1]))

    rows=ordered([(n//5,n) for n in range(34)])
    t,k=rows[16]
    after=[(at,key) for at,key in rows if at<t or (at==t and key>k)]
    require(rows[:17]+after==rows and len(after)==17,"keyset boundary")

    def eligible_for_delivery(grant, recipient, received, edition, current):
        return (grant["purpose"]=="delivery" and grant["recipient"]==recipient
                and not grant["revoked"] and grant["start"]<=received<grant["end"]
                and current==edition)

    grant=dict(purpose="delivery",recipient="A",start=10,end=20,revoked=False)
    for changes,recipient,received,edition,expected in [
        ({}, "A",10,2, True), ({},"A",20,2,False), ({},"A",15,1,False),
        ({},"B",15,2,False), ({"revoked":True},"A",15,2,False)]:
        require(eligible_for_delivery({**grant,**changes},recipient,received,edition,2)==expected,
                (changes,recipient,received,edition))
    print("Reference rules: 6 request outcomes, 1 pagination boundary, 5 delivery outcomes")


if __name__=="__main__":
    handoffs()
    examples()
    decisions()
