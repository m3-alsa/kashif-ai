"""D10.3. Roll back closure so the independent withdrawal checks can reuse the engagement."""
from uuid import uuid4

from django.db import transaction
from django.utils.timezone import now
from dictionary_probe import api,check


@transaction.atomic
def exercise(manager,analyst,reviewer,other,path,write,delivery,grants,grant):
    case = api(manager,path)
    report = api(manager,path+"/reports",period=case["period_id"])["items"][0]
    root = "reports/"+report["id"]
    preview = api(manager,root+"/delivery-preview")
    check(preview["grants"][0]["id"]==delivery["id"] and "scope" not in preview["grants"][0],"grant exposure")
    api(analyst,root+"/delivery-preview",expected=403)
    info = api(manager,root+"/pdf",dict(version_id=report["current_id"],sha256=preview["sha256"]),
               period=case["period_id"],key=uuid4())
    stamp = now().isoformat().replace("+00:00","Z")
    data = dict(recipient_ref="A",authorization_id=delivery["id"],requested_at=stamp,available_at=stamp,
                received_at=stamp,receipt_ref="R-0001",sha256=preview["sha256"],report_version_id=report["current_id"])
    send = root+"/deliveries"
    key = uuid4()
    write(send,dict(data,recipient_ref="B"),409,report["version"])
    write(send,dict(data,sha256="a"*64),409,report["version"])
    write(send,dict(data,pdf_sha256="0"*64),409,report["version"])
    data["pdf_sha256"] = info["sha256"]
    receipt = write(send,data,201,report["version"],key=key)
    check(receipt["pdf_sha256"]==info["sha256"],"wrong delivered PDF")
    check(receipt==write(send,data,201,report["version"],key=key),"receipt replay")
    trace = root+"/trace?authorization_id="+delivery["id"]+"&version_id="+report["current_id"]
    check(api(manager,trace)["total"]>=1,"missing trace")
    reason = dict(reason="Complete handover")
    write("authorizations/"+delivery["id"]+"/revoke",reason,200,delivery["version"])
    current = api(manager,path+"/reports",period=case["period_id"])["items"][0]
    write(send,dict(data,receipt_ref="R-0002"),409,current["version"])
    check(api(manager,send)["total"]==1,"historical receipt lost")
    write(path+"/close",reason,409,case["version"])
    status = api(manager,path+"/readiness")
    check(status["missing_followups"],"missing ownership not detected")
    write(grants,dict(grant,purpose="followup",contract_ref="Followup permission"))
    for record in status["required"]:
        founding = dict(founding_occurrence_id=record["occurrence_id"],scope_key=record["scope_key"],
                        manual_reason="Customer agreement",due=grant["ends_at"])
        route = "findings/"+record["finding_id"]+"/followups"
        cycle = write(route,founding,201,record["version"])
        write(route,founding,409,record["version"])
        endpoint = "followups/"+cycle["id"]
        for person,role,permission in [(other,"owner","submit"),(reviewer,"reviewer","verify")]:
            member = api(person,"auth/session")["user"]["id"]
            body = dict(account_id=member,role=role,permissions=[permission],reason="Post-report work")
            write(endpoint+"/assignments",body,201,api(manager,endpoint)["version"])
            if role=="owner":
                write(path+"/close",reason,409,case["version"])
        check(api(manager,endpoint+"/assignments")["total"]==2,"missing responsibility")
        api(analyst,endpoint,expected=404,period=case["period_id"])
    status = api(manager,path+"/readiness")
    check(not status["closure_issues"],"unexpected closure issues "+str(status["closure_issues"]))
    closed = write(path+"/close",reason,200,status["version"])
    check(closed["status"]=="closed" and api(manager,send)["total"]==1,"closure duplicated receipt")
    check(api(other,"followups")["total"]>=1,"no follow-up after closure")
    api(other,path,expected=404)
    check(api(reviewer,path)["status"]=="closed","last reviewer lost archive")
    print("D10.3: historic receipt, blocked close, scoped assignments and separate archive OK",flush=True)
    import risk_probe
    risk_probe.exercise(manager,other,analyst,reviewer,write,grant,grants,path)
    transaction.set_rollback(True)
