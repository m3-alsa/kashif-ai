"""D06.4 acceptance, using the isolated reading probe's receipts and catalog."""
from time import monotonic, sleep
from uuid import uuid4

from dictionary_probe import api, check
from evidence.models import OperationInput, ProfileVersion, Receipt
from workflow.models import Job


def exercise(write, actor, reviewer, other, path, period):
    def row(code, name):
        version = ProfileVersion.objects.get(profile__code=code)
        receipt = Receipt.objects.get(batch__reference_code="Readings",original_name=name)
        return dict(row_id=str(uuid4()),source=version.profile.source,profile_version_id=str(version.pk),
                    inputs=[dict(role="primary",receipt_id=str(receipt.pk))])

    xml = row("qa.xml","report.xml")
    second = dict(xml,row_id=str(uuid4()),overrides=[dict(key="sections",value="hosts")])
    lines = row("qa.strict","report.jsonl")
    lines["overrides"] = [dict(key="invalid_lines",value="partial_review")]
    data = dict(name="Evidence review",policy="continue_independent",rows=[xml,second,lines],
                dependencies=[dict(consumer=second["row_id"],provider=xml["row_id"],required_output_role="@complete")])
    task = api(actor,path+"/tasks",data,201,period=period,key=uuid4())
    route = "tasks/"+task["id"]
    def preview():
        return api(actor,route+"/preflight",period=period)
    api(other,route+"/preflight",expected=404,period=period)
    api(reviewer,route+"/preflight",expected=403)
    plan = preview()
    check(not plan["issues"] and len(plan["pins"])==3, str(plan))
    def confirm(pins, key, status):
        return api(actor,route+"/confirm",dict(pins=pins),status,version=task["version"],period=period,key=key)
    confirm(plan["pins"][1:],uuid4(),409)
    version = ProfileVersion.objects.get(pk=xml["profile_version_id"])
    reader = version.profile
    def toggle(enabled):
        reader.refresh_from_db()
        write("readers/"+str(reader.pk),dict(active=enabled,reason="QA"),200,reader.version,"put")
    toggle(False)
    blocked = preview()
    check(blocked["pins"] is None and len(blocked["issues"])==2,"missing per-row blocks")
    confirm(plan["pins"],uuid4(),409)
    check(not Job.objects.filter(owner_ref=task["id"]).exists() and
          not OperationInput.objects.filter(operation__task_id=task["id"]).exists(),"partial commit")
    toggle(True)
    key = uuid4()
    accepted = confirm(preview()["pins"],key,202)
    outcome = api(actor,"requests/"+str(key)+"?action=confirmTask",period=period)
    check(outcome["result_ref"]==task["id"] and outcome["state"]=="committed","lost response")
    end = monotonic()+80
    while monotonic()<end:
        result = api(actor,route+"/monitor",period=period)
        if result["state"] in ("failed","partial","completed","waiting"):
            break
        sleep(.5)
    check(result["state"]=="partial", str(result))
    check(accepted==confirm(plan["pins"],key,202),"confirmation replay changed")
    check(Job.objects.filter(owner_ref=task["id"]).count()==1,"duplicate work")
    operations = api(actor,path+"/operations?limit=100",period=period)["items"]
    ids = set()
    for pin in plan["pins"]:
        ref = "operations/"+pin["operation_id"]
        op = api(reviewer,ref)
        snapshot = next(row for row in operations if row["id"]==op["id"])
        # Health is sampled independently of the operation. A freshness threshold
        # can pass between the collection and detail requests.
        check(op["attempts"]==1 and op["receipt_ids"]==pin["receipt_ids"],"mixed inputs")
        check({**snapshot,"health":op["health"]} == op, "operation changed across projections")
        check(snapshot["health"]["active"]==op["health"]["active"], "reader state differs")
        url = "attempts/"+op["attempt_id"]+"/outputs"
        api(other,url,expected=404)
        output = api(actor,url,period=period)["items"][0]
        check(output["attempt_id"]==op["attempt_id"] and output["receipt_id"]==pin["receipt_ids"][0],"wrong attempt")
        ids.add(op["reading_id"])
    check(len(ids)==3 and None not in ids,"mixed readings")
    for pin in plan["pins"]:
        op = next(row for row in operations if row["id"]==pin["operation_id"])
        window = "?operation_id="+op["id"]+"&attempt_id="+op["attempt_id"]
        check(api(actor, path+"/summary"+window, period=period)["rows"] is None, "unapplied shown as zero")
        reading = "readings/" + op["reading_id"]
        preview_result = api(actor, reading+"/comparison",period=period)
        partial = op["stage"]=="partial"
        api(actor, reading+"/apply",dict(comparison_id=preview_result["comparison_id"],accept_partial=partial,
            reason="Check attempt counts"),version=preview_result["context_version"],period=period,key=uuid4())
        totals = api(actor, path+"/summary"+window, period=period)
        check(totals["rows"] == int(partial), "operation counts or empty reading")
        check(api(actor,path+"/findings"+window,period=period)["total"]==int(partial), "attempt filter")
    print("D08.1: scoped operation and attempt, unknown vs applied zero OK", flush=True)
    exercise_availability(write, actor, path, period)
    print("D06.4: disabled reader, atomic commit, response recovery, distinct attempts and outputs OK",flush=True)


def exercise_availability(write, actor, path, period):
    """E08. Hold the commit until the manager changes the reader, avoiding timing races."""
    from django.db import transaction
    from evidence.contracts import PACKAGES
    from evidence.models import ReaderProfile
    from workflow.models import Operation

    reader = write("readers", dict(source="csv",code="qa.csv",name="Availability CSV"))
    ref = "readers/"+reader["id"]

    def current():
        return ReaderProfile.objects.get(pk=reader["id"]).version

    def publish():
        draft = write(ref+"/versions",PACKAGES["csv"],version=current())
        return write("profiles/"+draft["id"]+"/transition",dict(state="published",reason="QA"),200,draft["version"])

    def toggle(value):
        write(ref,dict(active=value,reason="Maintenance"),200,current(),"put")

    def wait(route, state):
        end = monotonic()+65
        while monotonic()<end:
            result = api(actor,route+"/monitor",period=period)
            if result["state"]==state:
                return result
            sleep(.4)
        raise AssertionError(str(result))

    publish()
    publish()
    version = publish()
    files = Receipt.objects.filter(batch__reference_code="Readings", media_type="text/csv")
    rows = [dict(row_id=str(uuid4()), source="csv", profile_version_id=version["id"],
        inputs=[dict(role="primary", receipt_id=str(files.get(original_name=name).pk))],
        overrides=[dict(key="delimiter",value=delimiter)])
        for name,delimiter in [("comma.csv",","),("semicolon.csv",";")]]
    graph = dict(name="E08",policy="wait",rows=rows,dependencies=[dict(provider=rows[0]["row_id"],
                 consumer=rows[1]["row_id"],required_output_role="@complete")])
    task = api(actor,path+"/tasks",graph,201,period=period,key=uuid4())
    route = "tasks/"+task["id"]
    pins = api(actor,route+"/preflight",period=period)["pins"]
    toggle(False)
    api(actor,route+"/confirm",dict(pins=pins),409,period=period,key=uuid4(),version=1)
    toggle(True)
    with transaction.atomic():
        api(actor,route+"/confirm",dict(pins=pins),202,period=period,key=uuid4(),version=1)
        publish()
        toggle(False)
    held = wait(route,"waiting")
    check(not Job.objects.filter(operation_id__in=[p["operation_id"] for p in pins]).exists(),"disabled start")
    toggle(True)
    api(actor,route+"/actions",dict(action="resume",reason="Available"),202,
        period=period,key=uuid4(),version=held["version"])
    wait(route,"completed")
    ops = list(Operation.objects.filter(task_id=task["id"]).order_by("position"))
    check([o.effective_values["delimiter"] for o in ops]==[",",";"] and
          all(o.profile_version.revision==3 and o.attempt_set.count()==1 for o in ops),"revision replaced")
    retained = ProfileVersion.objects.get(pk=version["id"])
    write("profiles/"+version["id"]+"/transition",dict(state="revoked",reason="QA"),200,retained.version)
    check(files.count()==2,"new deposits")
    print("D06.4 E08: two CSV settings, disable, revision 3 retained, resume and withdrawal OK",flush=True)
