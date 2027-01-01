"""D07.2 through the public endpoints on a disposable deployment only."""
from pathlib import Path
from uuid import uuid4

from dictionary_probe import api, check


def exercise(analyst, reviewer, other, case, period, strict, deposit, submit, wait, batch):
    prefix = case + "/findings"
    scope = "?engagement_id=" + case.split("/")[-1]
    old = api(analyst, prefix, period=period)["items"]
    check(len(old) == 1, "re-interpretation duplicated a finding")
    history = "findings/" + old[0]["id"] + "/occurrences" + scope
    observed = api(analyst, history, period=period)
    check(observed["total"] == 1 and len(observed["items"][0]["sources"]) == 2, "retired sources")
    api(other, prefix, expected=404)
    api(analyst, history, expected=403, period=str(uuid4()))
    api(analyst, prefix+"?severity=none", expected=400)
    api(analyst, prefix+"?reading_id=invalid", expected=400)
    check(api(analyst, case+"/summary")["partial"], "partial file was ignored")
    windows = []
    for index, names in enumerate((("a", "support"), ("b",)), 1):
        created = api(analyst, case+"/batches", dict(reference="Window "+str(index), source="Office",
            precision_kind="second", observed_at=f"2026-11-0{index}T10:00:00Z", observed_zone="UTC",
            coverage=["Office"], completeness="complete"), 201, period=period, key=uuid4())
        batch.update(created)
        for version, name in enumerate(names, 1):
            file = Path(__file__).parents[1]/"fixtures"/f"d07-2-{name}.jsonl"
            receipt = deposit(file.name, file.read_bytes(), version)
            row = wait(receipt, submit(receipt, strict), "complete")
            path = "readings/"+row["id"]
            comp = api(analyst, path+"/comparison", period=period)
            api(analyst, path+"/apply", dict(comparison_id=comp["comparison_id"], accept_partial=False),
                version=row["context_version"], period=period, key=uuid4())
        windows.append(dict(id=batch["id"], version=len(names)+1))
    result = api(analyst, prefix+"?q=F-17", period=period)
    check(result["total"] == 1, "same case split across receipts")
    check(result["items"][0]["severity"] == "medium", "stale severity from first reading")
    original = api(analyst, prefix+"?q=F-17&severity=high&batch_id="+windows[0]["id"], period=period)
    check(original["total"] == 1 and original["items"][0]["severity"]=="high", "lost older window severity")
    route = "findings/"+result["items"][0]["id"]
    check(api(analyst, route+scope, period=period)["verdict"] == "pending", "implicit verdict")
    api(other, route+scope, expected=404, period=str(uuid4()))
    items = api(analyst, route+"/occurrences"+scope, period=period)["items"]
    check(len(items)==2 and len({s["receipt_id"] for s in items[1]["sources"]})==2, "E09 sources missing")
    total = api(analyst, case+"/summary?q=F-17", period=period)
    check((total["rows"], total["unique_findings"], total["confirmed"]) == (3, 1, 0), "filtered totals")
    first = api(analyst, prefix+"?limit=1", period=period)
    api(analyst, prefix+"?limit=1&verdict=pending&cursor="+first["next_cursor"], expected=400, period=period)
    left, right = windows
    url = "batches/"+right["id"]+"/comparisons"
    body = dict(baseline_id=left["id"], baseline_version=left["version"])
    api(reviewer, url, body, 403, version=2, period=period, key=uuid4())
    api(analyst, url, body, 409, version=1, period=period, key=uuid4())
    token = uuid4()
    diff = api(analyst, url, body, 201, version=2, period=period, key=token)
    check(diff == api(analyst, url, body, 201, version=2, period=period, key=token), "comparison replay")
    check(diff["scope"]=="full" and diff["persistent"]==[result["items"][0]["id"]] and
          len(diff["added"])==len(diff["absent"])==1, "A+B vs A+C")
    check(api(analyst, "findings/"+diff["absent"][0]+scope, period=period)["verdict"]=="pending", "auto-close")
    # A distinct definition at the same exact location needs an analyst decision.
    # The earlier two receipts for the same definition still exercise native deduplication.
    batch.update(api(analyst,case+"/batches",dict(reference="E09 supporting review",source="Office",
        precision_kind="second",observed_at="2026-11-03T09:00:00Z",observed_zone="UTC",
        coverage=["Office"],completeness="partial"),201,period=period,key=uuid4()))
    export = Path(__file__).parents[1]/"fixtures/d07-2-support.jsonl"
    receipt = deposit("supporting.jsonl",export.read_bytes().replace(b'F-17',b'independent-17'),1)
    reading = wait(receipt,submit(receipt,strict),"complete")
    path = "readings/"+reading["id"]
    view = api(analyst,path+"/comparison",period=period)
    api(analyst,path+"/apply",dict(comparison_id=view["comparison_id"],accept_partial=False),
        version=view["context_version"],period=period,key=uuid4())
    occurrence = api(analyst,prefix+"?reading_id="+reading["id"],period=period)["items"][0]
    primary = api(analyst,route+scope,period=period)
    check(primary["id"]!=occurrence["id"],"implicit match across definitions")
    api(analyst,route+"/matches",dict(right_id=occurrence["id"],right_version=occurrence["version"],
        action="merge",reason="Independent documentation of F-17"),201,period=period,
        version=primary["version"],key=uuid4())
    sources = api(analyst,route+"/occurrences"+scope,period=period)["items"]
    check(len({s["receipt_id"] for item in sources for s in item["sources"]})==4,"lost F-17 support")
    diff = api(analyst,"batches/"+batch["id"]+"/comparisons",body,201,version=2,period=period,key=uuid4())
    check(diff["scope"]=="partial" and not diff["absent"],"partial coverage treated as proof")
    print("E09: F-17 independent support and incomplete window OK",flush=True)
    import decisions_probe
    decisions_probe.exercise(analyst, reviewer, other, case, period, strict, deposit, submit, wait, batch)
    print("D07.2: two receipts, replay, assignment scope, counts and full window comparison OK", flush=True)
