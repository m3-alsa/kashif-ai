"""Disposable finding exports have two independent permission checks."""
from hashlib import sha256
from uuid import uuid4
from dictionary_probe import api, check


def prepare(actor,case,period):
    rows=api(actor,case+"/findings?order=severity,-source")["items"]
    fingerprint=sha256("\n".join(r["id"]+":"+str(r["version"]) for r in rows).encode()).hexdigest()
    return dict(format="csv", columns=["source","severity"],order="severity,-source",filters="severity=high",
                mask="1"+"0"*(len(rows)-1),snapshot=fingerprint)


def exercise(actor,other,case,period):
    body=prepare(actor,case,period)
    route=case+"/finding-exports"
    key=uuid4()
    api(other,route,body,404,period=period,key=uuid4())
    api(actor,route,dict(body,columns=["asset_id"]),422,period=period,key=uuid4())
    api(actor,route,dict(body,snapshot="a"*64),409,period=period,key=uuid4())
    api(actor,route,dict(body,filters="severity=critical"),409,period=period,key=uuid4())
    for fmt in ("csv","xlsx"):
        key=uuid4()
        spec=dict(body,format=fmt)
        reply=api(actor,route,spec,period=period,key=key)
        check(reply["count"]==1,"unselected records exported")
        data=dict(spec,ticket=reply["ticket"])
        api(actor,route+"/file",dict(data,mask="1"*len(body["mask"])),409,period=period,key=key)
        response=actor.post("/api/v1/"+route+"/file",data,secure=True,content_type="application/json",
            headers={"Idempotency-Key":str(key),"X-Period-ID":period,"X-CSRFToken":api(actor,"auth/csrf")["csrf_token"]})
        check(response.status_code==200 and sha256(response.content).hexdigest()==reply["digest"],"export byte mismatch")
        check("no-store" in response["Cache-Control"] and fmt in response["Content-Disposition"],"unsafe download")
        if fmt=="csv":
            check(response.content.decode("utf-8-sig").splitlines()==['"Source","Severity"','"Tool 9","high"'],"wrong fields")
    print("T05: authorized export subset, stale and changed requests, hash and attachment OK",flush=True)
    return lambda: api(actor,route+"/file",data,404,period=period,key=key)
