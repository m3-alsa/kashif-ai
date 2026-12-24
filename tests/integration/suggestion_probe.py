"""Exercise the actual HTTP and worker boundaries with the disposable test adapter."""
from time import monotonic, sleep
from uuid import uuid4

from dictionary_probe import api, check


def enable(manager, session):
    row = next(r for r in api(manager,"components?limit=100")["items"] if r["code"]=="assistant.local")
    check(not row["active"],"automatic opt-in")
    path = "components/"+row["id"]
    data = dict(active=True,values=[],reason="return_to_service",model_release=row["release"])
    for body,status in [(dict(data,model_release="https://invalid.test"),422),(data,200)]:
        api(manager,path,body,status,version=row["version"],period=session,key=uuid4(),method="put")


def exercise(reviewer,analyst,period,other,report,editor,item,saved):
    route = "decisions/"+report["decision_id"]+"/suggestions"
    body = dict(snapshot_id=report["snapshot_id"],items=[item])
    api(analyst,route,expected=403,period=other)

    def post(data,status=202,key=None):
        return api(reviewer,route,data,status,period=period,key=key or uuid4())

    def wait_for(predicate):
        until = monotonic()+30
        while monotonic()<until:
            row = predicate()
            if row:
                return row
            sleep(.15)
        raise AssertionError("suggestion worker did not advance")

    def state():
        return api(reviewer,route,period=period)["items"][0]

    wait_for(lambda: api(reviewer,editor,period=period)["assistant"]["ready"])
    post(dict(body,items=[str(uuid4())]),422)
    post(dict(body,items=[item,item]),422)
    first = post(body)
    cancelled = "suggestions/"+first["request_id"]
    working = wait_for(lambda: (r if (r:=state())["state"]=="working" else None))
    api(reviewer,cancelled+"/cancel",dict(reason="Test cancellation"),period=period,
        version=working["version"],key=uuid4())
    key = uuid4()
    new = post(body,key=key)
    check(new==post(body,key=key),"second job on replay")
    post(body,409)
    wait_for(lambda: state()["state"]=="succeeded")
    check(not api(reviewer,cancelled+"/items",period=period)["total"],"late result")
    check(api(reviewer,editor,period=period)==saved,"proposal overwrote editor")
    items = api(reviewer,"suggestions/"+new["request_id"]+"/items",period=period)["items"]
    check(len(items)==1 and items[0]["item_id"]==item,"citation changed")
    row = items[0]
    path = "suggestion-items/"+row["id"]+"/choice"
    data = dict(choice="edited",body="Reviewed guidance",report_version=saved["version"])
    def choose(payload,status=200,key=None):
        return api(reviewer,path,payload,status,version=row["version"],period=period,key=key or uuid4())
    choose(dict(data,report_version=saved["version"]-1),409)
    choose(dict(data,choice="kept"),422)
    key = uuid4()
    check(choose(data,key=key)==choose(data,key=key),"decision replay")
    choose(data,409)
    result = api(reviewer,editor,period=period)
    check(result["recommendations"]==[dict(item_id=item,body=data["body"],provenance="assisted",
                                           suggestion_item_id=row["id"])],"attribution lost")
    print("D10.2: disabled by default, authorization, cancel in flight, scoped choice and replay OK",flush=True)
    return result
