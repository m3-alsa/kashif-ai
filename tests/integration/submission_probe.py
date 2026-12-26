"""D09.1. A replacement reading invalidates preview but not an already delivered snapshot."""
from uuid import uuid4

from dictionary_probe import api, check


def exercise(analyst, reviewer, other, case, period, receipt, strict, submit, wait, selected, context_id):
    draft, preview, versions = (case+"/"+part for part in ("draft","preview","submissions"))
    reviewer_period = api(reviewer,case)["period_id"]
    plan = dict(summary="Office review", items=[selected["id"]], gaps=["Limited to approved records"])
    api(analyst, draft, expected=404, period=period)
    api(reviewer, draft, expected=403, period=reviewer_period)
    api(other, draft, expected=404, period=period)
    api(analyst,draft,dict(plan,items=[str(uuid4())]),422,period=period,key=uuid4(),version=0,method="put")
    key = uuid4()
    saved = api(analyst,draft,plan,period=period,key=key,version=0,method="put")
    check(saved==api(analyst,draft,plan,period=period,key=key,version=0,method="put"),"draft replay")
    api(analyst,draft,plan,409,period=period,key=uuid4(),version=0,method="put")
    check(saved==api(analyst,draft,period=period),"draft not saved")

    def replace():
        result=wait(receipt,submit(receipt,strict,context_id),"complete")
        reading="readings/"+result["id"]
        diff=api(analyst,reading+"/comparison",period=period)
        api(analyst,reading+"/apply",dict(comparison_id=diff["comparison_id"],accept_partial=False),
            version=diff["context_version"],period=period,key=uuid4())

    def send(view, status=201, key=None):
        return api(analyst,versions,dict(preview_id=view["preview_id"]),status,period=period,
                   version=saved["version"],key=key or uuid4())

    obsolete=api(analyst,preview,period=period)
    check(not obsolete["issues"] and api(analyst,versions,period=period)["total"]==0,"preview side effect")
    check(obsolete["selected"][0]["id"]==selected["id"],"preview identity")
    replace()
    send(obsolete,409)
    fresh=api(analyst,preview,period=period)
    key=uuid4()
    issued=send(fresh,key=key)
    check(issued==send(fresh,key=key),"submission replay")
    send(fresh,409)
    route="submissions/"+issued["id"]
    first=api(reviewer,route+"/items",period=reviewer_period)
    check(first["total"]>0 and first["items"][0]["evidence"],"empty snapshot")
    check(api(reviewer,route,period=reviewer_period)["summary"]==plan["summary"],"missing summary")
    api(other,route,expected=404,period=period)
    replace()
    check(api(reviewer,route+"/items",period=reviewer_period)==first,"frozen citations changed")
    import review_probe
    review_probe.exercise(analyst,reviewer,case,period,reviewer_period,saved,issued,first)
    print("D09.1: draft, replay, stale preview, immutable citations and reviewer access OK",flush=True)
