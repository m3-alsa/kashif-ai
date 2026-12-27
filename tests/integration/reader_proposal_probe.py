"""R08. Only run via the disposable engagement scenario."""
from copy import deepcopy
from uuid import uuid4
from dictionary_probe import api,check
from evidence.contracts import PACKAGES


def exercise(write,manager,analyst,reviewer,other,case,period):
    route="reader-proposals"
    check({"office-1","office-2"}<=set(e["id"] for e in api(manager,"reader-extensions")["entries"]),
          "missing trusted extensions")
    settings=deepcopy(PACKAGES["mapped_csv"])
    settings["defaults"][1]["value"]="Review Tool"
    body=dict(source="mapped_csv",settings=settings,submit=False)
    def save(data,expected,ref=case+"/reader-proposals",version=None,key=None):
        return api(analyst,ref,data,expected,period=period,version=version,key=key or uuid4(),
                   method="put" if version else "post")
    save(dict(body,sample="private"),422)
    save(dict(body,settings=PACKAGES["mapped_csv"],submit=True),422)
    save(dict(body,settings=dict(settings,script="not allowed")),422)
    key=uuid4()
    draft=save(body,201,key=key)
    check(save(body,201,key=key)==draft,"duplicate proposal")
    ref=route+"/"+draft["id"]
    api(reviewer,route,expected=403)
    for person in (manager,other):
        check(api(person,route)["total"]==0,"private draft exposed")
    check(api(analyst,route)["items"][0]["settings"]==settings,"settings lost")
    save(dict(body,submit=True),200,ref,1)
    save(body,409,ref,1)
    decision=ref+"/review"
    approve=dict(decision="publish",reason="Checked the mappings")
    api(analyst,decision,approve,403,period=period,version=2,key=uuid4())
    write(decision,dict(decision="return",reason="Change headers"),200,2)
    check(api(analyst,route)["items"][0]["state"]=="returned","missing feedback")
    save(dict(body,submit=True),200,ref,3)
    write(decision,dict(approve,reason=""),422,4)
    approval_key=uuid4()
    result=write(decision,approve,200,4,key=approval_key)
    check(write(decision,approve,200,4,key=approval_key)==result,"duplicated reader on replay")
    check(result["state"]=="published" and result["published_id"],"publication missing")
    save(body,409,ref,5)
    write(decision,approve,409,5)
    profile="profiles/"+result["published_id"]
    before=api(manager,profile)
    def defaults(profile):
        return {o["key"]:o["value"] for o in profile["defaults"]}
    check(before["state"]=="published" and defaults(before)==defaults(settings),"mapping changed")
    write(profile+"/transition",dict(state="revoked",reason="Withdraw"),200,before["version"])
    check(api(manager,profile)["defaults"]==before["defaults"],"withdrawal changed evidence")
    print("R08: drafts, isolation, correction, publication, immutable withdrawal OK",flush=True)

    def after_transfer():
        check(api(analyst,route)["total"]==0 and api(other,route)["total"]==0,"proposal crossed a handoff")
        save(body,404,key=key)
        api(other,ref,body,404,period=api(other,case)["period_id"],version=5,key=uuid4(),method="put")
        print("R08: expired assignment and replay denied after handoff",flush=True)
    return after_transfer
