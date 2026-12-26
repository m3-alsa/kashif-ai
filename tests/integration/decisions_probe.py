"""E07. Drive the same assignment, uploads, reader, API and durable history as an analyst."""
from pathlib import Path
from uuid import uuid4
from dictionary_probe import api, check


def exercise(analyst, reviewer, other, case, period, strict, deposit, submit, wait, batch):
    batch.update(api(analyst, case+"/batches", dict(reference="E07", source="Office",
        precision_kind="second", observed_at="2026-11-03T10:00:00Z", observed_zone="UTC",
        coverage=["Office"], completeness="complete"), 201, period=period, key=uuid4()))
    file = Path(__file__).parents[1]/"fixtures/d08-1-e07.jsonl"
    receipt = deposit(file.name, file.read_bytes(), 1)
    reading = wait(receipt, submit(receipt, strict), "complete")
    path = "readings/"+reading["id"]
    comp = api(analyst,path+"/comparison",period=period)
    api(analyst, path+"/apply",dict(comparison_id=comp["comparison_id"],accept_partial=False),
        version=reading["context_version"],period=period,key=uuid4())
    suffix = "?engagement_id="+case.split("/")[-1]
    window = "?reading_id="+reading["id"]
    rows = api(analyst,case+"/findings"+window,period=period)["items"]
    check(len(rows)==5, "incorrect initial projection")
    entries = {row["title"]:row for row in rows}
    left, right = entries["Account policy"], entries["Account review"]
    check(left["asset_id"]==right["asset_id"], "exact endpoint split")
    def route(item):
        return "findings/"+item["id"]
    def history(item):
        return api(analyst,route(item)+"/occurrences"+suffix,period=period)["items"]
    location = route(left)+"/matches"
    def send(item, action, status, version, target_version, previous=None, key=None, who=analyst):
        body = dict(right_id=item["id"],right_version=target_version,action=action,reason="Same evidence location")
        if previous:
            body["previous_id"] = previous
        return api(who,location,body,status,period=period,version=version,key=key or uuid4())
    v,w=left["version"],right["version"]
    send(right,"merge",403,v,w,who=reviewer)
    send(right,"merge",403,v,w,who=other)
    send(entries["Billing review"],"merge",422,v,1)
    send(dict(id=str(uuid4())),"merge",404,v,1)
    send(right,"merge",409,v,w+1)
    token=uuid4()
    merged=send(right,"merge",201,v,w,key=token)
    check(merged==send(right,"merge",201,v,w,key=token),"match replay")
    primary=api(analyst,route(left)+suffix,period=period)
    check(primary["title"]=="Account policy" and primary["severity"]=="medium","primary label changed")
    check(len({s["observation_id"] for item in history(left) for s in item["sources"]})==3, "lost citations")
    check(api(analyst,location+suffix,period=period)["total"]==1, "match history")
    send(right,"undo",201,v+1,w+1,merged["id"])
    check(len(history(right))==1 and api(analyst,case+"/summary"+window)["unique_findings"]==5,"undo")
    send(right,"undo",409,v+2,w+2,merged["id"])
    send(right,"reject",201,v+2,w+2)
    send(right,"merge",201,v+3,w+3)
    send(right,"separate",201,v+4,w+4)
    merged=send(right,"merge",201,v+5,w+5)
    for item in (left,entries["Billing review"],entries["Portal review"]):
        row=api(analyst, route(item)+suffix,period=period)
        url=route(item)+"/decisions"
        body=dict(verdict="confirmed",reason="Evidence independently reviewed",occurrence_id=history(item)[0]["id"])
        version=row["version"]
        api(reviewer,url,body,403,period=period,version=version,key=uuid4())
        api(analyst,url,dict(body,reason="  "),422,period=period,version=version,key=uuid4())
        api(analyst,url,dict(body,occurrence_id=history(entries["Order review"])[0]["id"]),
            422,period=period,version=version,key=uuid4())
        key=uuid4()
        result=api(analyst,url,body,version=version,period=period,key=key)
        check(result["verdict"]=="confirmed" and result==api(analyst,url,body,version=version,period=period,key=key),
              "judgement not repeatable")
        api(analyst,url,body,409,version=version,period=period,key=uuid4())
        audit=api(analyst,url+suffix,period=period)["items"]
        check(len(audit)==1 and audit[0]["reason"]==body["reason"] and audit[0]["sources"],"missing proof")
    send(right,"undo",409,v+7,w+6,merged["id"])
    totals=api(analyst,case+"/summary"+window,period=period)
    check((totals["rows"],totals["unique_findings"],totals["confirmed"])==(6,4,3),"E07 counts")
    enriched = route(left)+"/enrichments"
    refs = api(analyst,"knowledge/revisions?q=CVE-2026-1060")["items"]
    link = dict(revision_id=refs[0]["id"], explanation="Manual reference review")
    original = api(analyst,route(left)+suffix,period=period)
    v = original["version"]
    api(reviewer,enriched,link,403,period=period,version=v,key=uuid4())
    api(analyst,enriched,dict(link,revision_id=refs[-1]["id"]),409,period=period,version=v,key=uuid4())
    token = uuid4()
    item = api(analyst,enriched,link,201,period=period,version=v,key=token)
    check(api(analyst,enriched,link,201,period=period,version=v,key=token)==item,"enrichment replay")
    history_item = api(analyst,enriched+suffix,period=period)["items"][0]
    check(history_item["prior_version"]==v and history_item["revision_id"]==refs[0]["id"],"missing provenance")
    selected = api(analyst,route(left)+suffix,period=period)
    check(selected["verdict"]=="confirmed" and selected["priority"]==3,"enrichment changed judgement")
    print("D08.2: local reference, stale revision, scope, replay and priority OK",flush=True)
    import submission_probe
    submission_probe.exercise(analyst,reviewer,other,case,period,receipt,strict,submit,wait,left,comp['context_id'])
    print("D08.1: E07 6/4/3, verdict proof, exact identity, replay, conflict and undo OK",flush=True)
