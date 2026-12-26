"""Concurrent reviewer decisions, unavailable originals and preserved corrections."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

from django.db import connections

from dictionary_probe import api,check
from evidence.custody import vault
from evidence.models import Receipt
from reviews.models import Report


def exercise(analyst, reviewer, case, period, other_period, saved, issued, items):
    with connections["default"].cursor() as cursor:
        cursor.execute("SELECT current_database(), current_user")
        check(cursor.fetchone()==("kashif_test", "kashif_test_runtime"), "disposable test project required")
    path="submissions/"+issued["id"]+"/decision"
    selected=items["items"][0]
    note=dict(item_id=selected["item_id"],body="Clarify the scope of this finding")
    body=dict(snapshot_id=issued["snapshot_id"],accepted=False,reason="Summarize limitations",notes=[note])

    def review(data, status=201, token=None):
        return api(reviewer,path,data,status,period=other_period,key=token or uuid4(),version=issued["number"])

    api(analyst,path,body,403,period=period,key=uuid4(),version=1)
    review(dict(body,reason="  "),422)
    review(dict(body,notes=[dict(note,item_id=str(uuid4()))]),422)
    review(dict(body,snapshot_id=str(uuid4())),409)
    token=uuid4()
    decision=review(body,token=token)
    check(decision==review(body,token=token) and decision["report_id"] is None, "return replay")
    check(api(analyst,path,period=period)["notes"]==[note],"note lost")
    review(body,409)
    corrected = dict(summary="Scope clarified",items=saved["items"],gaps=saved["gaps"])
    update=api(analyst,case+"/draft",corrected,period=period,key=uuid4(),version=saved["version"],method="put")
    preview=api(analyst,case+"/preview",period=period)
    draft=api(analyst,case+"/submissions",dict(preview_id=preview["preview_id"]),
              201,period=period,key=uuid4(),version=update["version"])
    check(draft["number"]==2 and draft["snapshot_id"]!=issued["snapshot_id"],"resubmission not frozen")
    check(api(analyst,path,period=period)["notes"]==[note],"original decision replaced")

    url="submissions/"+draft["id"]
    action=url+"/decision"
    approve=dict(snapshot_id=draft["snapshot_id"],accepted=True)
    receipt=Receipt.objects.get(pk=selected["evidence"][0]["receipt_id"])
    store=vault()
    original=store.path("original",receipt.storage_key)
    data=original.read_bytes()
    # This probe runs on the disposable project and restores even on assertion failure.
    original.unlink()
    try:
        check(not api(reviewer,url,period=other_period)["can_accept"],"missing evidence allowed")
        api(reviewer,action,approve,409,period=other_period,key=uuid4(),version=2)
    finally:
        store.put("original",receipt.storage_key,data)
    api(reviewer,action,expected=404,period=other_period)
    check(api(reviewer,url,period=other_period)["can_accept"],"restored evidence not detected")
    barrier=Barrier(2)
    csrf=api(reviewer,"auth/csrf")["csrf_token"]

    def accept(_):
        try:
            barrier.wait(timeout=10)
            return reviewer.post("/api/v1/"+action,approve,secure=True,content_type="application/json",
                headers={"X-CSRFToken":csrf,"X-Period-ID":other_period,"X-Expected-Version":"2",
                         "Idempotency-Key":str(uuid4())}).status_code
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        check(sorted(pool.map(accept,range(2)))==[201,409],"concurrent acceptance")
    final=api(reviewer,action,period=other_period)
    check(final["accepted"] and Report.objects.filter(engagement_id=case.split("/")[-1]).count()==1,"report count")
    check(Report.objects.filter(pk=final["report_id"],decision_id=final["id"]).exists(),"report reference")
    import report_probe
    report_probe.exercise(reviewer,analyst,case,other_period,period,final,draft)
    print("D09.2: return, resubmit, missing evidence, restore and one concurrent approval OK",flush=True)
