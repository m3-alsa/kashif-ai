"""Restricted HTTP rehearsal for an independent follow-up period, after closure."""
from datetime import timedelta
from uuid import uuid4
from unittest.mock import patch

from django.utils.timezone import now
from dictionary_probe import api,check


def exercise(manager,owner,analyst,reviewer,write,grant,grants,case):
    from remediation.expiry import process_expiries
    from evidence.models import Receipt
    from operations.models import Notification
    entry = api(owner,"followups")["items"][0]
    period = entry["period_id"]
    root = "followups/"+entry["id"]
    def read():
        return api(manager,root)
    def stamp(days):
        return (now()+timedelta(days=days)).isoformat().replace("+00:00","Z")
    deadline = dict(revised_due=stamp(4),reason="Agreed extension")
    previous = read()
    updated = write(root+"/due-changes",deadline,201,previous["version"])
    check(updated["original_due"]==previous["original_due"] and
          updated["current_due"]!=updated["original_due"],"deadline reset")
    write(root+"/due-changes",deadline,409,previous["version"])
    auth = write(grants,dict(grant,purpose="risk",contract_ref="Risk committee"))
    from reviews.freeze import originals
    receipt = next(r for r in Receipt.objects.filter(engagement_id=case.split("/")[-1]).order_by("number")
                   if not originals(r.engagement,{r.pk}))
    proof = str(receipt.pk)
    def propose():
        data = dict(starts_at=stamp(.5),ends_at=stamp(1),reason="Time-limited customer waiver")
        return api(owner,root+"/risks",data,201,period=period,version=read()["version"],key=uuid4())
    row = propose()
    decision = dict(state="accepted",reason="Board approval",authorization_id=auth["id"])
    path = "risks/"+row["id"]
    write(path+"/decision",decision,422,row["version"])
    write(path+"/decision",dict(decision,proof_ref=str(uuid4())),409,row["version"])
    decision["proof_ref"]=proof
    api(owner,path+"/decision",decision,403,period=period,version=row["version"],key=uuid4())
    selected = write(path+"/decision",decision,200,row["version"])
    check(selected["effective"]=="scheduled" and read()["risk_status"]=="scheduled","future waiver marked active")
    other = propose()
    write("risks/"+other["id"]+"/decision",decision,409,other["version"])
    declined = write("risks/"+other["id"]+"/decision",dict(state="rejected",authorization_id=auth["id"],
                     reason="Already covered"),200,other["version"])
    check(declined["state"]=="rejected","reasoned rejection failed")
    items = api(owner,root+"/history",period=period)["items"]
    check({"due","assignment","risk"}<={r["kind"] for r in items},"history incomplete")
    with patch("remediation.expiry.now",return_value=now()+timedelta(days=2)):
        process_expiries()
        process_expiries()
    check(Notification.objects.filter(recipient_id=api(manager,"auth/session")["user"]["id"],kind="risk_expired",object_ref=entry["id"]).count()==1,
          "expiry replay was not deduplicated")
    write(path+"/revoke",dict(reason="Rescinded"),200,selected["version"])
    check(read()["current_due"]==updated["current_due"] and read()["risk_status"]=="none",
          "waiver altered deadline or remained in force")
    check(any(item["kind"]=="risk_revoked" for item in api(manager,"notifications?limit=100")["items"]),
          "withdrawal notice missing")
    for person in (analyst,owner):
        data = dict(role="owner",account_id=api(person,"auth/session")["user"]["id"],
                    permissions=["submit"],reason="Rotating responsibility")
        write(root+"/assignments",data,201,read()["version"])
    api(owner,root+"/risks",period=period,expected=403)
    check(read()["original_due"]==previous["original_due"],"reassignment altered deadline")
    api(owner,case,expected=404)
    import verification_probe
    verification_probe.exercise(manager,owner,reviewer,write,case,entry["id"])
    print("D11.1: scoped owner, due history, proof, overlap, expiry, revoke and handoff OK",flush=True)
