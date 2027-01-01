"""Run API01 contract checks without a live application or database."""
from collections import Counter
import json
import re
from uuid import UUID

from jsonschema import Draft202012Validator as Schema, FormatChecker
from openapi_spec_validator import validate
import build as b


def check(ok, why):
    if not ok:
        raise AssertionError(why)


def audit(doc):
    """Check role gates, concurrency sources, requirements and physical references."""
    ops, touched, scenarios = {}, set(), set()
    refs = b.ROOT.parent / "reviews"
    required = set(re.findall(r"\x60(GET|POST) ([^\x60 ]+)\x60", (refs/"R3-data-contracts.md").read_text("utf-8")))
    available = set(re.findall(r"^\| (S\d+) \|", next((refs/"R1").glob("R1.8*.md")).read_text("utf-8"), re.M))
    goals = set(re.findall(r"^\| (K\d+) \|", (refs/"R10-traceability.md").read_text("utf-8"), re.M))
    check(len(required) == 9, required)
    imports = {"importScope", "submitImport", "advanceImport", "importStatus"}
    for path, actions in doc["paths"].items():
        for method, a in actions.items():
            name = a["operationId"]
            check(name not in ops, name)
            ops[name] = a
            required.discard((method.upper(), path[1:]))
            check(a["x-requirement"] in goals and set(a["x-scenarios"]) <= available, name)
            check(set(a["x-roles"]) <= set(b.roles.values()) and a["x-roles"], name)
            check((name in ("csrf","login")) == ("public" in a["x-roles"]), name)
            check(a["tags"][0] in {t["area"] for t in b.tables.values()}, name)
            touched.update(a["x-tables"])
            scenarios.update(a["x-scenarios"])
            headers = {p["name"] for p in a["parameters"] if p["in"]=="header" and p["required"]}
            expected = set() if name in ("csrf","login") else {"Session"}
            delegated = name in imports or name == "mcpBridge"
            if delegated:
                expected = {"ImportBearer" if name in imports else "McpBearer"}
                check(all(p["name"] not in {"X-Period-ID","Idempotency-Key"} for p in a["parameters"]), name)
                errors = [v["content"]["application/json"]["schema"]["$ref"].split("/")[-1]
                          for k,v in a["responses"].items() if not k.startswith("2")]
                check(set(errors) == ({"ImportProblem"} if name in imports else {"Problem"}), name)
                check(a["x-roles"] == (["analyst"] if name in imports else ["reviewer"]), name)
                if name == "submitImport":
                    check(headers == {"X-Expected-Version","X-Import-Format","X-Batch-ID","X-Duplicate-Policy"}, name)
            if method != "get":
                expected.add("CSRF")
                if name != "login" and not delegated:
                    check("X-Period-ID" in headers, name)
                if name not in ("login","logout","changePassword") and not delegated:
                    check("Idempotency-Key" in headers, name)
            else:
                check("requestBody" not in a, name)
            check(a["security"] == ([{k: [] for k in expected}] if expected else []), name)
            if target := a["x-version-source"]:
                check(target in a["x-tables"] and a["x-version-field"] in b.tables[target]["fields"]
                      and "X-Expected-Version" in headers, name)
            check("403" in a["responses"] and ("{id}" not in path or "404" in a["responses"]), name)
    check(imports <= ops.keys(), imports - ops.keys())
    check("mcpBridge" in ops, "Missing isolated MCP bridge")
    for name in ("importGrants","issueImportGrant","revokeImportGrant",
                 "mcpSettings","issueMcpGrant","activateMcpGrant","revokeMcpGrant"):
        check(ops[name]["x-roles"] == ["manager"], name)
    check(not required, required)
    check(set(b.tables)==touched, touched ^ set(b.tables))
    check({"S20","S31"} == available-scenarios, available-scenarios)
    for name, role in {"review":"reviewer","applyReading":"analyst","confirmTask":"analyst",
                       "deliver":"manager","contract":"manager","verifyProof":"reviewer",
                       "restore":"manager","decideRisk":"manager"}.items():
        check(ops[name]["x-roles"]==[role], name)
    print("Paths",len(doc["paths"]), "operations",len(ops),"R3 matched 9, DB references",len(touched),
          "scenario references",len(scenarios))
    print(dict(Counter(op["tags"][0] for op in ops.values())))


def examples(doc, events):
    """Positive and negative probes of the actual serialized schemas."""
    schemas = doc["components"]["schemas"]
    count = Counter()
    def case(model, valid, **data):
        rule = events if model=="wire" else {**schemas[model],"components":doc["components"]}
        errors = list(Schema(rule,format_checker=FormatChecker()).iter_errors(data))
        check((not errors)==valid, (model,data,errors[:1]))
        count["valid" if valid else "rejected"] += 1

    a,c,d = (str(UUID(int=i)) for i in (1,2,3))
    stamp = "2026-12-22T00:00:00Z"
    grant = dict(period_id=a, minutes=30, format="nmap-xml")
    case("ImportGrantInput",True,**grant)
    for change in (dict(minutes=120),dict(format="csv"),dict(batch_id=c)):
        case("ImportGrantInput",False,**{**grant,**change})
    case("Empty",True)
    case("Empty",False,apply=True)
    duplicate = dict(code="duplicate_receipt",message="Review",correlation_id=c,issues=[])
    case("ImportProblem",True,**duplicate)
    case("Problem",False,**duplicate)
    case("IssuedImportGrant",True,id=a,token=None)
    case("ImportGrants",False,external=True,grants=[],analysts=[],token="hidden")
    result = dict(schema_version=1, operation_id=a, receipt_id=c, reading_id=d, state="complete",
                  outcome=dict(unique=3,repeated=0,context=1,rejected=0), reason_code=None)
    case("ImportStatus",True,**result)
    case("ImportStatus",False,**result,original_name="private")
    case("ImportStatus",False,**{**result,"state":"applied"})
    case("ImportStatus",False,**{**result,"schema_version":2})
    mcp = dict(period_id=a,minutes=15,resources=["outcome"])
    case("McpInput",True,**mcp)
    for resources in ([],["outcome","outcome"],["findings","file"]):
        case("McpInput",False,**{**mcp,"resources":resources})
    case("McpInput",False,**mcp,engagement_id=a)
    case("McpActivation",True,reviewed=True)
    case("McpActivation",False,reviewed=False)
    bridge = dict(event="list",resource=None,host="LM Studio",host_version="0.3.18",
                  protocol="2025-06-18",request_id=c)
    case("McpBridgeInput",True,**bridge)
    for change in (dict(host="remote"),dict(protocol="other"),dict(host_version="1.02.3"),
                   dict(host_version="1234567890.1.0"),dict(host_version="0.1.2\n"),
                   dict(event="read"),dict(resource="findings"),dict(event="execute"),dict(query="term")):
        case("McpBridgeInput",False,**{**bridge,**change})
    for event in ("read","confirm","cancel"):
        case("McpBridgeInput",True,**{**bridge,"event":event,"resource":"findings"})
    findings = dict(severity=dict(critical=5,high=10,medium=15,low=5,info=0,unknown=0),
                    verdict=dict(pending=10,potential=5,confirmed=20,false_positive=0,inconclusive=0))
    outcome = dict(unique=40,repeated=10,context=5,rejected=5)
    reply = dict(mode="active",resources=["findings"],withheld=False,data=findings)
    case("McpBridgeResult",True,**reply)
    case("McpBridgeResult",False,**{**reply,"resources":["outcome"]})
    case("McpBridgeResult",False,**{**reply,"data":outcome})
    case("McpBridgeResult",True,**{**reply,"data":outcome,"resources":["outcome","findings"]})
    case("McpBridgeResult",True,**{**reply,"mode":"probe","data":None})
    case("McpBridgeResult",True,**{**reply,"withheld":True,"data":None})
    for change in (dict(withheld=True),dict(data={**findings,"title":"private"}),dict(token="secret")):
        case("McpBridgeResult",False,**{**reply,**change})
    case("McpSettings",True,enabled=False,ready=False,model_release="local",assignments=[],grants=[],
         example=dict(outcome=outcome,findings=findings))
    case("Review",False,accepted=False,snapshot_id=a)
    case("Review",False,accepted=False,snapshot_id=a,reason=" ")
    case("Review",True,accepted=True,snapshot_id=a)
    case("Review",True,accepted=False,snapshot_id=a,reason="نقص",notes=[dict(item_id=d,body="دليل ناقص")])
    case("Review",False,accepted=True,snapshot_id=a,notes=[])
    case("Review",False,accepted=False,snapshot_id=a,reason="نقص",notes=[dict(body="نقص")])
    case("Review",False,accepted=True,snapshot_id=a,reviewer_id=c)
    case("Review",False,accepted=True,snapshot_id="bad")
    case("Apply",False,comparison_id=c,accept_partial=True)
    case("Apply",True,comparison_id=c,accept_partial=True,reason="ملف ناقص")
    case("Apply",True,comparison_id=c,accept_partial=False)
    risk = dict(authorization_id=a,reason="موثّق")
    case("RiskDecision",False,state="accepted",**risk)
    case("RiskDecision",True,state="accepted",proof_ref=c,**risk)
    case("RiskDecision",False,state="rejected",proof_ref=c,**risk)
    batch = dict(reference="B",source="sample",coverage=["archive"],completeness="partial")
    case("BatchInput",False,precision_kind="unknown",**batch)
    case("BatchInput",True,precision_kind="unknown",missing_reason="غير مسجل",**batch)
    case("BatchInput",False,precision_kind="unknown",missing_reason="غير مسجل",observed_at=stamp,**batch)
    case("BatchInput",True,precision_kind="minute",observed_at=stamp,observed_zone="UTC",**batch)
    grant = dict(contract_ref="A",grantor="X",scope=["summary"],starts_at=stamp,ends_at="2027-01-01T00:00:00Z")
    case("GrantInput",False,purpose="delivery",**grant)
    case("GrantInput",True,purpose="delivery",recipient_ref="R",**grant)
    case("GrantInput",False,purpose="assessment",recipient_ref="R",**grant)
    case("RestoreInput",False,confirmed=False,isolated_target_ref=a,manifest_digest="a"*64)
    case("Choice",False,choice="edited",report_version=1)
    case("Choice",False,choice="kept")
    case("Choice",False,choice="kept",body="manual",report_version=1)
    case("Choice",True,choice="edited",report_version=1,body="تعديل")
    case("CycleInput",True,policy_id=c,founding_occurrence_id=a,scope_key="A")
    case("CycleInput",False,policy_id=c,manual_reason="Conflict",founding_occurrence_id=a,scope_key="A")
    case("Confirmation",False,pins=[])
    case("TaskInput",True,name="تجربة",policy="wait",rows=[dict(row_id=a),dict(row_id=c)],dependencies=[])
    case("TaskInput",False,name="تجربة",policy="wait",rows=[dict(row_id=a,extra=True)],dependencies=[])
    for n in (None,0):
        case("Summary",True,rows=n,unique_findings=n,confirmed=n,partial=True)
    event = dict(event_id=c,job_id=a,sequence=2,contract_version=1,category="state",occurred_at=stamp,
                 correlation_id=d,engagement_id=None,entity_id=a,data=dict(state="done"))
    case("wire",True,type="subscribe",job_id=a,period_id=d,after=0)
    case("wire",True,type="event",event=event)
    case("wire",False,type="event",event={**event,"sequence":0})
    case("wire",False,type="event",event={**event,"contract_version":2})
    case("wire",False,type="event",event={**event,"data":dict(state="done",storage_key=a)})
    case("wire",False,type="approve",job_id=a)
    case("wire",False,type="revoked",code="permission_changed",job_id=a)
    case("Delta",True,mode="events",through=2,has_more=False,events=[event],snapshot=None)
    snap = dict(mode="snapshot",through=2,has_more=False,events=[],
                snapshot=dict(id=a,version=3,state="done",last_seq=2))
    case("Delta",True,**snap)
    case("Delta",False,**{**snap,"events":[event]})
    case("Delta",False,**{**snap,"snapshot":None})
    print("Schema examples",dict(count))


def replay():
    """Reference consumer oracle for S12. No socket or running server."""
    cursor, known = 7, {}
    for seq, identity, expected in [(9,"b","recover"),(8,"a","apply"),(9,"b","apply"),
                                    (8,"a","ignore"),(9,"other","resync")]:
        if seq <= cursor:
            action = "ignore" if known.get(seq)==identity else "resync"
        elif seq != cursor+1:
            action = "recover"
        else:
            known[seq],cursor,action = identity,seq,"apply"
        check(action==expected,action)
    check(cursor==9, "unexpected cursor")
    print("Reference replay: 5 transitions OK")


if __name__ == "__main__":
    b.build(check=True)
    doc = json.loads((b.ROOT/"openapi.json").read_text("utf-8"))
    wire = json.loads((b.ROOT/"events.schema.json").read_text("utf-8"))
    validate(doc)
    Schema.check_schema(wire)
    for schema in doc["components"]["schemas"].values():
        Schema.check_schema(schema)
    audit(doc)
    examples(doc,wire)
    replay()
    print("API01 baseline OK (contract only)")
