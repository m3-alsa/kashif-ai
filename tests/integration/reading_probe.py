"""Run only from the disposable engagement probe. Exercise both Docker readers."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from time import monotonic, sleep
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connections
from dictionary_probe import api, check
from evidence.contracts import PACKAGES
from evidence.isolation import run


def exercise(write, analyst, reviewer, other, case, period, *, fleet=None, mapped_only=False, journey=None):
    csv = (Path(__file__).parents[1]/"fixtures/e08-availability.csv").read_bytes()
    check(len(run("csv", csv, {})["rows"])==2, "CSV sandbox unavailable")
    batch = api(analyst, case+"/batches", dict(reference="Readings", source="Saved reports",
        precision_kind="unknown", missing_reason="External", coverage=["Office"], completeness="partial"),
        201, period=period, key=uuid4())

    def publish(source, code, partial=False):
        if journey and not partial:
            body = dict(code=code,name=code,source=source,publish_reason="Standard saved inventory")
            api(analyst,"readers",body,403,period=period,key=uuid4())
            key = uuid4()
            reader = write("readers", body, key=key)
            check(write("readers",body,key=key)==reader,"reader provisioning replay")
            versions = api(analyst,"readers/"+reader["id"]+"/versions")
            check(versions["total"]==1 and versions["items"][0]["state"]=="published","no native default")
            return versions["items"][0]
        reader = write("readers", dict(code=code, name=code, source=source))
        spec = deepcopy(PACKAGES[source])
        if partial:
            spec["defaults"][0]["value"] = "partial_review"
        draft = write("readers/"+reader["id"]+"/versions", spec, version=reader["version"])
        return write("profiles/"+draft["id"]+"/transition", dict(reason="QA", state="published"),
                     200, draft["version"])

    def deposit(name, data, version, batch=batch):
        url = "/api/v1/batches/"+batch["id"]+"/receipts"
        response = analyst.post(url, {"file":SimpleUploadedFile(name,data)}, secure=True,
            headers={"Idempotency-Key":str(uuid4()), "X-Period-ID":period, "X-Expected-Version":str(version),
                     "X-CSRFToken":api(analyst,"auth/csrf")["csrf_token"]})
        check(response.status_code==201,"reading fixture admission")
        ref = "receipts/"+response.json()["id"]
        api(analyst, ref+"/copies", {"reason":"Inspect"}, 202, period=period, key=uuid4())
        end = monotonic()+20
        while monotonic()<end:
            if any(i["copy_kind"]=="working" and i["outcome"]=="verified"
                   for i in api(analyst, ref+"/integrity")["items"]):
                return ref
            sleep(.25)
        raise AssertionError("copy unavailable")

    def submit(ref, profile, context=None, status=202):
        body = dict(profile_version_id=profile["id"], reason="Compare saved evidence")
        if context:
            body["context_id"] = context
        key = uuid4()
        result = api(analyst,ref+"/readings",body,status,period=period,key=key)
        if status==202:
            check(api(analyst,ref+"/readings",body,202,period=period,key=key)==result,"duplicate interpretation")
            return result["job_id"]

    def wait(ref, job, expected):
        end = monotonic()+60
        while monotonic()<end:
            row = next(r for r in api(analyst,ref+"/readings")["items"] if r["job_id"]==job)
            if row["state"]!="running":
                check(row["state"]==expected, str(row["issues"]))
                return row
            sleep(.5)
        raise AssertionError("reader did not settle")

    if journey:
        return journey(deposit,submit,wait,publish)
    if mapped_only:
        from evidence.models import Observation
        from test_tabular_results import workbook, TABLE, TEXT
        samples = [
            ("installed",b"REVIEW host=host.test|id=F01|title=Sample|risk=Urgent"),
            ("xlsx",workbook()),
            ("txt",TEXT.encode()),
            ("html",TABLE.encode()),
            ("xml",b'<report><item id="F01"><host>host.test</host><title>Sample</title><risk>Urgent</risk></item></report>'),
            ("yaml",b'- host: host.test\n  id: F01\n  title: Sample\n  risk: Urgent\n'),
            ("csv",b"host,id,title,risk,extra\nhost.test,F01,Sample,Urgent,private\n"),
            ("json",b'{"events":[{"node":{"host":"host.test"},"id":"F01","title":"Sample","risk":"Urgent"}]}'),
            ("jsonl",b'{"host":"host.test","id":"F01","title":"Sample","risk":"Urgent"}\n'),
        ]
        for n,(fmt,raw) in enumerate(samples,1):
            source = "mapped_"+fmt
            reader = write("readers",dict(code="mapped."+fmt,name="Review "+fmt,source=source))
            tool = "Tool "+str(n)
            options = dict(index_rejected="true",tool=tool,identifier="id",name="title",
                           address="host",severity="risk",level_high="Urgent")
            if fmt=="json":
                options.update(records="events",address="node.host")
            if fmt=="xml":
                options.update(records="report.item",identifier="@id")
            if fmt=="xlsx":
                options.update(sheet="1")
            if fmt=="txt":
                options.update(separator="pipe")
            if fmt=="html":
                options.update(table="1")
            if fmt=="installed":
                from evidence.extensions import installed
                options.update(adapter="office-1",stamp=installed()["office-1"]["digest"])
            spec = dict(PACKAGES[source],defaults=[dict(key=k,value=v) for k,v in options.items()])
            versions = "readers/"+reader["id"]+"/versions"
            if fmt=="installed":
                api(analyst,"reader-extensions",expected=403)
                broken=deepcopy(spec)
                broken["defaults"][-1]["value"]="0"*64
                write(versions,broken,422,reader["version"])
            write(versions,dict(spec,defaults=spec["defaults"][1:]),422,reader["version"])
            draft = write(versions,spec,version=reader["version"])
            profile = write("profiles/"+draft["id"]+"/transition",dict(reason="QA",state="published"),200,draft["version"])
            ref = deposit("mapped.txt" if fmt=="installed" else "mapped."+fmt,raw,n)
            row = wait(ref,submit(ref,profile),"complete")
            url = "readings/"+row["id"]
            obs = Observation.objects.get(reading_id=row["id"])
            tabular = fmt in {"xlsx","txt","html"}
            check(obs.raw_value["severity"]==("high" if tabular else "Urgent") and obs.normalized["severity"]=="high" and
                  "private" not in str(obs.raw_value),"lost or excessive raw evidence")
            check(api(reviewer,case+"/findings")["total"]==n-1,"unapproved result exposed")
            comparison = api(analyst,url+"/comparison",period=period)
            api(analyst,url+"/apply",dict(comparison_id=comparison["comparison_id"],accept_partial=False),
                version=1,period=period,key=uuid4())
            results = api(reviewer,case+"/findings?severity=high")
            check(results["total"]==n and any(item["source"]==tool and item["title"]==("مراجعة" if tabular else "Sample")
                for item in results["items"]), "mapped result attribution or identity")
            api(other,"observations/"+str(obs.id),expected=404)
            if n==3:
                from urllib.parse import quote
                ordered=case+"/findings?order=severity,-source&limit=2"
                first=api(reviewer,ordered)
                for sort in ("priority","asset_name,-last_seen,verdict","title","-severity"):
                    view=api(reviewer,case+"/findings?order="+sort)
                    check(view["total"]==3 and len({r["id"] for r in view["items"]})==3,"unstable sort")
                tied=api(reviewer,case+"/findings?order=severity")
                ids=[r["id"] for r in tied["items"]]
                check(ids==sorted(ids),"ties not resolved by id")
                check(first["total"]==3 and [r["source"] for r in first["items"]]==["Tool 3","Tool 2"],
                      "secondary order was ignored")
                cursor="&cursor="+quote(first["next_cursor"],safe="")
                tail=api(reviewer,ordered+cursor)
                check([r["source"] for r in tail["items"]]==["Tool 1"] and not tail["next_cursor"],"bad ordered tail")
                for changed in ("&severity=high","&q=Sample"):
                    api(reviewer,ordered+changed+cursor,expected=400)
                api(reviewer,ordered.replace("-source","source")+cursor,expected=400)
                api(reviewer,ordered.replace("limit=2","limit=1")+cursor,expected=400)
                api(analyst,ordered+cursor,expected=400)
                api(other,ordered,expected=404)
                for invalid in ("source,source","source,-source","unknown","source,,title","severity,title,source,verdict"):
                    api(reviewer,case+"/findings?order="+invalid,expected=400)
                api(reviewer,ordered.replace("limit=2","limit=250"),expected=400)
            if n==4:
                api(reviewer,ordered+cursor,expected=400)
                changed=api(reviewer,ordered)
                check(changed["total"]==4,"stale window after new result")
                print("T02: ordered cursor, filter, role, assignment and concurrent insertion OK",flush=True)
            if fmt=="installed":
                def reader_version():
                    return next(r["version"] for r in api(analyst,"readers?limit=100")["items"] if r["id"]==reader["id"])
                def revision(adapter):
                    values=dict(options,adapter=adapter,stamp=installed()[adapter]["digest"])
                    settings=dict(spec,defaults=[dict(key=k,value=v) for k,v in values.items()])
                    candidate=write(versions,settings,version=reader_version())
                    return write("profiles/"+candidate["id"]+"/transition",
                                 dict(state="published",reason="Checked version"),200,candidate["version"])
                second=revision("office-2")
                write("profiles/"+second["id"]+"/transition",dict(state="revoked",reason="Rollback"),200,second["version"])
                third=revision("office-1")
                check(third["revision"]==3 and third["id"]!=profile["id"],"restored a withdrawn ID")
                check(api(analyst,ref+"/readings")["items"][0]["profile_version_id"]==profile["id"],"stale extension pin")
        from table_views_probe import exercise as verify_views
        verify_views(analyst,reviewer,other,case,period)
        from export_probe import exercise as verify_export
        denied_export=verify_export(analyst,other,case,period)
        print("R04-R10: eight formats and pinned extension, immutable rollback and human approval OK",flush=True)
        return denied_export

    xml = publish("nmap","qa.xml")
    if fleet:
        from hashlib import sha256
        from findings.models import AssetSource
        sample = Path(fleet).read_bytes()
        check(sha256(sample).hexdigest() == "43d2dffea3effffba53d33a9d376a90d9bb18f330d3ff097ed44a21d677105ab",
              "Use the original fleet training file only")
        start = monotonic()
        ref = deposit("nmap-fleet-return.xml", sample, 1)
        reading = wait(ref, submit(ref, xml), "complete")
        check(reading["count"] == 6000, "incomplete observation set")
        ready = monotonic()
        url = "readings/" + reading["id"]
        api(other, url+"/comparison", expected=404)
        # Exercise the same cursor size as the analyst UI against the whole file.
        from collections import Counter
        from urllib.parse import urlencode
        kinds = Counter()
        page_start = monotonic()
        cursor = None
        seen = 0
        while True:
            query = {"limit": 50}
            if cursor:
                query["cursor"] = cursor
            page = api(analyst, url+"/observations?"+urlencode(query), period=period)
            check(page["total"] == 6000 and len(page["items"]) == 50, "unexpected fleet page size")
            check([item["ordinal"] for item in page["items"]] == list(range(seen+1,seen+51)),
                  "fleet observations out of file order")
            kinds.update(item["kind"] for item in page["items"])
            seen += len(page["items"])
            cursor = page["next_cursor"]
            if not cursor:
                break
            check(seen < 6000, "cursor overflow")
        check(seen == 6000, "missing fleet observations")
        page_time = monotonic()-page_start
        check(kinds == {"host":600,"service":5400}, "unexpected host or port count")
        print(f"R3 fleet pages PASS 120 pages in source order, paging={page_time:.2f}s", flush=True)
        comparison = api(analyst, url+"/comparison", period=period)
        check(len(comparison["differences"]) == 28800, "incomplete field comparison")
        body = dict(comparison_id=comparison["comparison_id"], accept_partial=False)
        api(reviewer, url+"/apply", body, 403, period=period, key=uuid4(), version=1)
        inventory = case+"/assets"
        check(api(analyst, inventory, period=period)["total"] == 0, "premature inventory")
        before = monotonic()
        key = uuid4()
        result = api(analyst, url+"/apply", body, period=period, key=key, version=1)
        applied = monotonic()
        check(api(analyst, url+"/apply", body, period=period, key=key, version=1) == result, "replay failed")
        sources = AssetSource.objects.filter(observation__reading_id=reading["id"])
        check(sources.count() == 28800, "incomplete citations")
        check(sources.values("observation_id").distinct().count() == 6000, "missing observations")
        check(sources.exclude(service_id=None).values("service_id").distinct().count() == 2000, "wrong services")
        findings = case+"/findings?reading_id="+reading["id"]
        check(api(analyst, findings, period=period)["total"] == 0, "inventory fabricated findings")
        list_start = monotonic()
        check(api(analyst, inventory, period=period)["total"] == 600, "wrong asset count")
        list_time = monotonic()-list_start
        print(f"R3 fleet inventory={list_time:.2f}s", flush=True)
        check(list_time < 15, "inventory exceeded the web request deadline")
        print(f"R3 fleet PASS 600 hosts 5400 port rows 2000 services 28800 citations "
              f"intake={ready-start:.2f}s compare+guards={before-ready-page_time:.2f}s apply={applied-before:.2f}s", flush=True)
        # A CSV can repeat an XML address. Preserve independent citations until human review.
        from urllib.parse import quote
        address = sources.filter(field="address", observation__kind="host").first()
        label = address.observation.normalized["address"]
        route = inventory + "?q=" + quote(label, safe="")
        before_ids = {a["id"] for a in api(analyst, route, period=period)["items"]}
        check(str(address.asset_id) in before_ids, "missing XML asset")
        profile = publish("csv", "qa.inventory")
        ref = deposit("office.csv", f"status;address\r\nup;{label}\r\n".encode(), 2)
        imported = wait(ref, submit(ref, profile), "complete")
        url = "readings/" + imported["id"]
        comparison = api(analyst, url+"/comparison", period=period)
        check({a["id"] for a in api(analyst, route, period=period)["items"]} == before_ids,
              "CSV visible before approval")
        api(analyst, url+"/apply", dict(comparison_id=comparison["comparison_id"], accept_partial=False),
            version=1, period=period, key=uuid4())
        after_ids = {a["id"] for a in api(analyst, route, period=period)["items"]}
        check(before_ids < after_ids and len(after_ids-before_ids)==1, "address merged across receipts")
        suffix = "?engagement_id="+case.split("/")[-1]
        for asset, expected in [(str(address.asset_id), reading), ((after_ids-before_ids).pop(), imported)]:
            path = "assets/"+asset+"/sources"+suffix
            facts = api(analyst, path, period=period)["items"]
            check(any(f["field"]=="address" and f["value"]==label for f in facts), "lost address")
            for fact in facts:
                observation = api(reviewer, "observations/"+fact["observation_id"])
                locators = {f["key"]: f["value"] for f in observation["field_sources"]}
                check(fact["locator"]==locators[fact["field"]], "citation drift")
                check(AssetSource.objects.filter(asset_id=asset, observation_id=observation["id"],
                      observation__reading_id=expected["id"], field=fact["field"]).exists(), "wrong reading")
            api(other, path, expected=404)
        print("R3 CSV and XML: shared address, approval boundary and separate field citations OK",flush=True)
        return
    strict = publish("nuclei","qa.strict")
    lenient = publish("nuclei","qa.partial",True)
    original = b'{"template-id":"Q","matched-at":"example.test"}\n{}\n'
    lines = deposit("report.jsonl",original,1)
    hosts = deposit("report.xml",b'<nmaprun><host><address addr="192.0.2.1"/><status state="up"/><ports>'
        b'<port protocol="tcp" portid="53"><state state="open"/><service product="Demo" version="1"/></port>'
        b'<port protocol="udp" portid="53"><state state="open"/></port></ports></host>'
        b'<host><address addr="192.0.2.1"/><status state="up"/></host></nmaprun>',2)
    submit(lines,xml,status=422)
    bad = submit(lines,strict)
    good = submit(hosts,xml)
    rejected = wait(lines,bad,"failed")
    complete = wait(hosts,good,"complete")
    check(rejected["count"] is None and complete["count"]==4,"contamination")
    check(analyst.get("/api/v1/"+lines+"/file",secure=True,headers={"X-Period-ID":period}).content==original,"changed original")
    url = "readings/"+complete["id"]
    item = api(reviewer,url+"/observations")["items"][0]
    source = "observations/"+item["id"]
    check(api(reviewer,source)==item and item["field_sources"],"missing source")
    api(other,source,expected=404)
    api(other,url+"/comparison",expected=404)
    api(reviewer,url+"/apply",{},403,period=period,key=uuid4(),version=1)
    inventory = case+"/assets?q=192.0.2.1"
    check(api(analyst,inventory,period=period)["total"]==0, "unapproved observations leaked")
    comparison = api(analyst,url+"/comparison",period=period)
    api(analyst,url+"/apply",dict(comparison_id=comparison["comparison_id"],accept_partial=False),
        version=1,period=period,key=uuid4())
    page = api(analyst,inventory+"&limit=1",period=period)
    check(page["total"]==2 and page["next_cursor"], "address-only identity merge")
    api(analyst,inventory,expected=403,period=str(uuid4()))
    api(other,inventory,expected=404)
    check(not api(reviewer,case+"/relations")["items"],"fabricated topology")
    suffix = "?engagement_id="+case.split("/")[-1]
    found = []
    for asset in api(analyst,inventory,period=period)["items"]:
        base = "assets/"+asset["id"]
        services = api(analyst,base+"/services"+suffix,period=period)["items"]
        facts = api(analyst,base+"/sources"+suffix,period=period)["items"]
        check(any(f["field"]=="address" for f in facts), "missing address locator")
        api(other,base+"/sources"+suffix,expected=404,period=str(uuid4()))
        if services:
            check(any(f["field"]=="release" and f["locator"].endswith("@version") for f in facts),"version lost")
        found.extend(services)
    check(sorted((s["transport"],s["port"]) for s in found)==[("tcp",53),("udp",53)], "wrong service keys")
    check(all(s["name"] is None for s in found), "guessed service name")
    print("D07.1: applied evidence, separate hosts, transport keys, locators and scope OK",flush=True)
    ctx = rejected["context_id"]
    submit(hosts,xml,ctx,404)
    partial = wait(lines,submit(lines,lenient,ctx),"partial")
    check(partial["issues"][0]["path"]=="line 2" and partial["count"]==1,"lost rejection")
    summary = case + "/summary"
    queue = api(analyst, summary, period=period).get("review_readings", [])
    check(len(queue)==1 and queue[0]["id"]==partial["id"] and queue[0]["count"]==1,
          "incomplete or unrelated reading in approval guide")
    check("review_readings" not in api(reviewer, summary), "reviewer received analyst shortcut")
    check("review_readings" not in api(analyst, summary+"?severity=high", period=period), "filtered leakage")
    path = "readings/"+partial["id"]
    before = api(analyst,path+"/comparison",period=period)
    check(before["differences"],"no diff")
    body = dict(comparison_id=before["comparison_id"],accept_partial=True)
    api(analyst,path+"/apply",body,422,version=1,period=period,key=uuid4())
    body["reason"]="Missing record noted"
    api(analyst,path+"/apply",dict(body,comparison_id=str(uuid4())),409,version=1,period=period,key=uuid4())
    token = uuid4()
    selected = api(analyst,path+"/apply",body,version=1,period=period,key=token)
    check(api(analyst,path+"/apply",body,version=1,period=period,key=token)==selected,"apply replay")
    api(analyst,path+"/apply",body,409,version=1,period=period,key=uuid4())
    candidates = [wait(lines,submit(lines,lenient,ctx),"partial") for _ in range(2)]
    check(not api(analyst, summary, period=period).get("review_readings"), "replacement advertised as first approval")
    print("R3 first approval guide: role, period, filters and replacements OK",flush=True)
    def decision(r):
        route = "readings/"+r["id"]
        comp = api(analyst, route+"/comparison",period=period)
        check(not comp["differences"] and comp["context_version"]==2, "context drift")
        return route+"/apply", dict(body,comparison_id=comp["comparison_id"])

    decisions = list(map(decision,candidates))
    csrf = api(analyst,"auth/csrf")["csrf_token"]
    def race(pair):
        try:
            route, values = pair
            return analyst.post("/api/v1/"+route,values,secure=True,content_type="application/json",
                headers={"X-CSRFToken":csrf, "X-Period-ID":period, "X-Expected-Version":"2",
                         "Idempotency-Key":str(uuid4())}).status_code
        finally:
            connections.close_all()
    with ThreadPoolExecutor(max_workers=2) as pool:
        check(sorted(pool.map(race,decisions))==[200,409],"two decisions committed")
    history = api(analyst,lines+"/readings")["items"]
    check(sum(r["applied"] for r in history)==1 and all(r["context_version"]==3 for r in history),"pointer mismatch")
    labels = api(analyst,case+"/assets?q=example.test",period=period)
    check(labels["total"]==1, "new interpretation duplicated the original host")
    links = api(analyst,"assets/"+labels["items"][0]["id"]+"/sources"+suffix,period=period)
    check(links["total"]==1, "retired citations remained visible")
    fresh = api(analyst,path+"/comparison")
    write("profiles/"+lenient["id"]+"/transition",dict(reason="QA trust",state="revoked"),200,lenient["version"])
    api(analyst,path+"/apply",dict(body,comparison_id=fresh["comparison_id"]),409,version=3,period=period,key=uuid4())
    submit(lines,lenient,status=409)
    check(api(analyst,lines+"/readings")["total"]==4,"new receipt or lost history")
    deposit("comma.csv",csv,3)
    deposit("semicolon.csv",csv.replace(b",", b";"),4)
    from findings_probe import exercise as inspect_findings
    inspect_findings(analyst, reviewer, other, case, period, strict, deposit, submit, wait, batch)
    print("D06.3: isolated XML/JSONL/CSV, failed vs partial, provenance, concurrency, stale apply and trust OK",flush=True)
    return source
