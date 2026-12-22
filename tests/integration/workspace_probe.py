"""Verify user-owned presentation data can never grant access to a past assignment."""
from uuid import uuid4
from access_probe import api, check


def check_layout(actor, other, path, period):
    session = api(actor, "auth/session")["period_id"]
    board = path+"/workspace"
    api(actor, "preferences", expected=404)
    api(actor, board, expected=403, period=str(uuid4()))
    api(other, board, expected=404, period=period)
    rows = api(actor, board, period=period)["rows"]
    active = [r for r in rows if r["attempts"]]
    left, right = active[:2]
    check(len(rows)==len({r["id"] for r in rows}), "duplicate rows")
    pins = [dict(engagement_id=path.split("/")[-1], period_id=period, operation_id=r["id"],
                 tab="timeline", attempt_id=r["attempts"][0]["id"]) for r in [left,right]]
    data = dict(columns=["operation","state"],widths=[190,150],theme="dark",density="compact",pinned=pins)
    key = uuid4()

    def put(status=200, body=data, version=0, token=None):
        return api(actor,"preferences",body,status,period=session,version=version,key=token or uuid4(),method="put")

    saved = put(token=key)
    check(saved==dict(data,version=1) and put(token=key)==saved, "layout replay or version")
    check(api(actor,"preferences")==saved, "missing layout")
    api(other,"preferences",expected=404)
    put(409)
    put(409,dict(data,theme="light"),token=key)
    for change in [dict(columns=["operation","private"]),dict(widths=[True,180]),dict(widths=[200]),
                   dict(pinned=[dict(pins[0],content="never persist")]),dict(pinned=pins*2),
                   dict(pinned=[dict(pins[0],tab="outputs")])]:
        put(422,dict(data,**change),1)
    put(403,dict(data,pinned=[dict(pins[0],attempt_id=pins[1]["attempt_id"])]),1)
    put(403,dict(data,pinned=[dict(pins[0],tab="outputs",output_id=str(uuid4()))]),1)
    check(put(200,dict(data,theme="light"),1)["version"]==2,"update failed")

    def stale():
        check(api(actor,"preferences")["pinned"]==[], "stale window references")
        put(403, token=key)
        print("D05.1: layout isolation, version, refs and assignment invalidation OK",flush=True)
    return stale
