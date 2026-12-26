"""Exercise D04.3 via HTTP while an isolated worker consumes real AMQP deliveries."""
from time import monotonic, sleep
from uuid import uuid4

from dictionary_probe import api, check, connection


def exercise(analyst, reviewer, other, period, path, source):
    rows = [dict(row, inputs=[dict(role="primary",receipt_id="00000000-0000-4000-8000-00000000000"+
                 ("1" if row["source"]=="nmap" else "2"))]) for row in source["rows"]]
    edge = dict(provider=rows[1]["row_id"], consumer=rows[2]["row_id"], required_output_role="@complete")
    draft = api(analyst,path+"/tasks",dict(source,rows=rows,dependencies=[edge]),201,period=period,key=uuid4())
    route = "tasks/"+draft["id"]+"/sample"

    def start(scenario):
        key = uuid4()
        def launch():
            return api(analyst,route,dict(scenario=scenario),201,period=period,key=key,version=1)
        result = launch()
        check(launch()==result, "duplicate sample")
        return "tasks/"+result["id"]

    def monitor(task):
        return api(analyst,task+"/monitor",period=period)

    def wait(task, condition):
        # A full retry and AMQP redelivery can span a repair pass on a busy laptop.
        deadline = monotonic()+60
        while monotonic()<deadline:
            snap=monitor(task)
            if condition(snap):
                return snap
            sleep(.18)
        raise AssertionError((snap["state"],[r["state"] for r in snap["rows"]]))

    def action(resource,row,verb,expected=202):
        key = uuid4()
        def send():
            return api(analyst,resource+"/actions",dict(action=verb,reason="Training review"),
                       expected,key=key,version=row["version"],period=period)
        response = send()
        if expected==202:
            check(response==send(), "lost decision receipt")
        return response

    task = start("normal")
    api(other,task+"/monitor",expected=404,period=period)
    api(reviewer,task+"/actions",dict(action="pause",reason="Test"),403,period=period,version=1,key=uuid4())
    active = wait(task,lambda s: [r["state"] for r in s["rows"]]==["running","running","waiting"])
    paused = action(task,active,"pause")
    action(task,active,"cancel",409)
    stopped = wait(task,lambda s:s["state"]=="paused")
    check(stopped["rows"][0]["done"]>0,"no safe checkpoint")
    action(task,stopped,"resume")
    partial = wait(task,lambda s:s["rows"][0]["state"]=="completed")
    op = "operations/"+partial["rows"][1]["id"]
    action(op,partial["rows"][1],"cancel")
    end = wait(task,lambda s:s["state"]=="partial")
    check([r["state"] for r in end["rows"]]==["completed","cancelled","skipped"],"coverage gap")
    job = "jobs/"+paused["job_id"]
    api(analyst,job,expected=400)
    api(other,job,expected=404,period=period)
    delta=api(analyst,job+"/events?after=0",period=period)
    check([e["sequence"] for e in delta["events"]]==list(range(1,delta["through"]+1)), "cursor gap")
    check(not api(analyst,job+"/events?after="+str(delta["through"]),period=period)["events"],"cursor replay")
    check(api(analyst,op+"/attempts",period=period)["items"][0]["outcome"]=="cancelled","attempt lost")
    with connection.cursor() as cur:
        cur.execute("SELECT count(*) FROM k_effect e JOIN k_job j ON j.id=e.job_id "
                    "JOIN k_operation o ON o.id=j.operation_id WHERE o.task_id=%s",[end["id"]])
        check(cur.fetchone()==(1,), "duplicate or missing synthetic result")
        cur.execute("SELECT count(*) FROM k_workflow_decision WHERE task_id=%s",[end["id"]])
        check(cur.fetchone()==(3,), "decision replay")
    task = start("failure")
    failed = wait(task,lambda s:s["rows"][1]["state"]=="failed")
    check(failed["rows"][0]["state"]=="paused","wait policy did not protect independent work")
    op = "operations/"+failed["rows"][1]["id"]
    action(op,failed["rows"][1],"retry")
    wait(task,lambda s:s["state"]=="completed")
    history = api(analyst,op+"/attempts",period=period)["items"]
    check(len(history)==2 and history[0]["previous_id"]==history[1]["id"], "broken retry chain")
    task = start("failure")
    failed = wait(task,lambda s:s["state"]=="waiting" and s["rows"][1]["state"]=="failed")
    action("operations/"+failed["rows"][1]["id"],failed["rows"][1],"skip")
    end=wait(task,lambda s:s["state"]=="partial")
    check(end["rows"][2]["reason"]=="dependency_lost","manual skip erased blocked dependency")
    task = start("transient")
    auto=wait(task,lambda s:s["state"]=="completed")
    attempts=api(analyst,"operations/"+auto["rows"][1]["id"]+"/attempts",period=period)["items"]
    check(len(attempts)==2 and attempts[0]["reason"]=="temporary","missing automatic retry")
    task = start("unknown")
    unknown = wait(task,lambda s:s["rows"][1]["reason"]=="unknown")
    op = "operations/"+unknown["rows"][1]["id"]
    action(op,unknown["rows"][1],"retry",409)
    action(op,unknown["rows"][1],"reconcile")
    wait(task,lambda s:s["state"]=="completed")
    check(api(analyst,op+"/attempts",period=period)["total"]==1,"reconcile started a retry")
    check(api(analyst,"tasks/"+draft["id"])["state"]=="draft","source changed")
    print("D04.3: safe stop, resume, isolated cancellation, gaps, retries, unknown and replay OK",flush=True)
