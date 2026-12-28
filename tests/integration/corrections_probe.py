"""Official replacement, stale references and failed storage on the isolated worker."""
from hashlib import sha256
from io import BytesIO
from xml.etree import ElementTree as ET
from zipfile import ZipFile
from time import monotonic,sleep
from uuid import uuid4

from django.db import transaction
from django.utils.timezone import now
from dictionary_probe import api,check
from evidence.custody import vault
from reviews.models import ReportVersion
from workflow.models import Job


def exercise(manager,reviewer,analyst,case,write,delivery):
    period = api(reviewer,case)["period_id"]
    session = api(manager,"auth/session")["period_id"]
    def report():
        return api(manager,case+"/reports",period=session)["items"][0]
    initial = report()
    root = "reports/"+initial["id"]
    first = ReportVersion.objects.get(pk=initial["current_id"])

    # Compare the published document with the accepted snapshot, never with live inventory.
    approved = next(s for s in api(reviewer,case+"/submissions",period=period)["items"]
                    if s["state"]=="accepted" and s["snapshot_id"]==initial["snapshot_id"])
    snapshot = "submissions/"+approved["id"]
    meta = api(reviewer,snapshot,period=period)
    items = api(reviewer,snapshot+"/items",period=period)["items"]
    receipts = {r["id"]:r for r in meta["overview"]["receipts"]}
    check(items and receipts and all(i["evidence"] for i in items), "missing approved evidence")

    def verify_index(content):
        with ZipFile(BytesIO(content)) as archive:
            doc = ET.fromstring(archive.read("word/document.xml"))
        rows = ["".join(row.itertext()) for row in doc.findall(".//{*}tr")]
        for item in items:
            for citation in item["evidence"]:
                file = receipts[citation["receipt_id"]]
                code = f"EV-{file['number']:03d}"
                check(any(code in row and file["sha256"] in row for row in rows), "file digest drift")
                check(any(code in row and citation["locator"] in row for row in rows), "locator drift")

    def download(version,expected=200):
        response = reviewer.get("/api/v1/"+root+"/file?version_id="+str(version.pk),secure=True,
                                headers={"X-Period-ID":period})
        check(response.status_code==expected,"wrong publication status")
        if expected==200:
            verify_index(response.content)
            check(sha256(response.content).hexdigest()==version.sha256,"report bytes changed")
        else:
            check(not response.content.startswith(b"PK"),"superseded report exposed")

    stamp = now().isoformat().replace("+00:00","Z")
    send = root+"/deliveries"
    receipt = write(send,dict(recipient_ref="A",authorization_id=delivery["id"],requested_at=stamp,
        available_at=stamp,received_at=stamp,receipt_ref="C-001",sha256=first.sha256,
        report_version_id=str(first.pk)),201,initial["version"])
    route = root+"/corrections"
    api(analyst,route,expected=403,period=api(analyst,case)["period_id"])
    def request():
        return write(route,dict(previous_id=str(first.pk),reason="Formal clarification"),201,report()["version"])
    def edit(row):
        value = api(reviewer,root+"/editor",period=period)
        doc = value["document"]
        check(doc["snapshot_id"]==initial["snapshot_id"],"correction moved the snapshot")
        doc["sections"].insert(1,dict(id="extra",kind="text",text="Reviewer note"))
        payload = dict(working_text="Approved clarification to the original text.",
                       recommendations=[dict(item_id=r["item_id"],body=r["body"],provenance="manual") for r in value["recommendations"]],correction_id=row["id"])
        payload["document"] = doc
        saved = api(reviewer,root+"/editor",payload,period=period,key=uuid4(),version=value["version"],method="put")
        check(saved["document"]==doc,"lost section order")
        check(ReportVersion.objects.get(pk=first.pk).body==first.body,"draft altered original edition")
        row["version"] = saved["correction_version"]
        preview = api(reviewer,root+"/preview",period=period)
        check(preview["document"]==doc,"preview dropped the structured draft")
        return dict(previous_id=str(first.pk),report_version=preview["version"],
                    template_release=preview["template_release"],preview_digest=preview["preview_digest"])
    def apply(row,data,status=202):
        return api(reviewer,"corrections/"+row["id"]+"/apply",data,status,
                   period=period,version=row["version"],key=uuid4())
    def cancel(row,expected=200):
        write("corrections/"+row["id"]+"/cancel",dict(reason="Withdraw request"),expected,row["version"])
    def wait(job,expected):
        end = monotonic()+60
        while monotonic()<end:
            if Job.objects.get(pk=job["job_id"]).state==expected:
                return
            sleep(.25)
        raise AssertionError("replacement job did not settle as "+expected)
    # Hold the commit until cancellation has beaten the worker's final check.
    with transaction.atomic():
        old = request()
        data = edit(old)
        job = apply(old,data)
        cancel(old)
    wait(job,"failed")
    download(first)
    apply(old,data,409)
    with transaction.atomic():
        active = request()
        payload = edit(active)
        job = apply(active,payload)
        key = Job.objects.get(pk=job["job_id"]).effect_key
        vault().put("report",key,b"Simulated incomplete write")
    wait(job,"failed")
    download(first)
    check(report()["current_id"]==str(first.pk),"failure removed live report")
    job = apply(active,payload)
    wait(job,"done")
    cancel(active,409)
    current = report()
    check(current["reference"]==initial["reference"] and current["snapshot_id"]==initial["snapshot_id"],
          "correction changed the reference or accepted snapshot")
    updated = ReportVersion.objects.get(pk=current["current_id"])
    first.refresh_from_db()
    check(first.replaced_at and not first.body and not first.storage_key and first.sha256!=updated.sha256,
          "replacement did not retire old content")
    check(updated.revision==2 and not current["correction_id"],"invalid next revision")
    api(manager,root+"/review-notes",period=session,expected=403)
    editions = api(reviewer,root+"/versions",period=period)["items"]
    delta = next(v["changes"] for v in editions if v["revision"]==2)
    check(any(c["kind"]=="summary" and c["state"]=="changed" for c in delta)
          and any(c["kind"]=="text" and c["state"]=="added" for c in delta)
          and all(set(c)=={"kind","state","position"} for c in delta),"unsafe or incomplete edition diff")
    check(not any("changes" in v for v in api(manager,root+"/versions",period=session)["items"]),
          "manager received internal comparison")
    import pdf_probe
    pdf_probe.retired(reviewer,period,first)
    download(first,404)
    download(updated)
    check(api(reviewer,snapshot,period=period)["submission"]==meta["submission"] and
          api(reviewer,snapshot+"/items",period=period)["items"]==items, "approved evidence changed")
    print("R3 Word: original and corrected editions match accepted receipt hashes and locators OK",flush=True)
    check(api(manager,send)["items"]==[receipt],"receipt changed or auto-delivery")
    check(api(manager,route,period=session)["total"]==2,"history incomplete")
    print("D11.3: cancellation, interrupted storage, successful replacement, superseded bytes denied, receipt retained OK",flush=True)
