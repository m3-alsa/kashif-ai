"""Manual report creation and verification without an inference server."""
from hashlib import sha256
from time import monotonic, sleep
from uuid import uuid4

from dictionary_probe import api,check
from reviews.models import Recommendation, ReportVersion


def exercise(reviewer, analyst, case, period, analyst_period, decision, draft):
    reports = case+"/reports"
    row = api(reviewer,reports,period=period)["items"][0]
    check(row["id"]==str(decision["report_id"]) and not row["current_id"],"wrong report")
    root = "reports/"+row["id"]
    editor = root+"/editor"
    preview = root+"/preview"
    api(analyst,editor,expected=403,period=analyst_period)
    saved = api(reviewer,editor,period=period)
    check(all(k in saved for k in ("inventory","client","case","period")),"missing frozen cover or inventory")
    item = api(reviewer,"submissions/"+draft["id"]+"/items",period=period)["items"][0]["item_id"]
    recommendation = dict(item_id=item,body="Document compensating controls.",provenance="manual")
    body = dict(working_text="Reviewed scope and limitations.",recommendations=[recommendation])

    def save(data,status=200):
        return api(reviewer,editor,data,status,method="put",period=period,key=uuid4(),version=saved["version"])

    save(dict(body,recommendations=[dict(recommendation,item_id=str(uuid4()))]),422)
    save(dict(body,recommendations=[dict(recommendation,provenance="assisted")]),422)
    check(saved["document"]["schema"]==1 and saved["document"]["snapshot_id"]==row["snapshot_id"],"missing legacy projection")
    templates = root+"/templates"
    api(analyst,templates,expected=403,period=analyst_period)
    versioned = dict(name="Test layout "+str(uuid4()),style=dict(size=11),kinds=["summary","findings"])
    api(reviewer,templates,dict(versioned,style={"client_logo":"private"}),422,period=period,version=0,key=uuid4())
    initial = api(reviewer,templates,versioned,period=period,version=0,key=uuid4())["items"][0]
    api(reviewer,templates,versioned,409,period=period,version=0,key=uuid4())
    draft_doc = dict(saved["document"],style=dict(size=11,template_id=initial["id"],template_version=initial["version"]))
    saved = save(dict(body,document=draft_doc))
    updated = api(reviewer,templates,dict(versioned,style={"size":14}),period=period,version=initial["version"],key=uuid4())["items"][0]
    check(updated["version"]==initial["version"]+1 and updated["id"]!=initial["id"],"template revision overwritten")
    check(api(reviewer,editor,period=period)["document"]==draft_doc,"template update changed a saved report")
    save(dict(body,document=dict(draft_doc,style=dict(template_id=str(uuid4()),template_version=1))),422)
    save(dict(body,document=dict(saved["document"],snapshot_id=str(uuid4()))),422)
    save(dict(body,document=dict(saved["document"],sections=[*saved["document"]["sections"],
        dict(id="foreign",kind="risks",item_ids=[str(uuid4())])])),422)
    first = save(body)
    save(body,409)
    saved = first
    old = api(reviewer,preview,period=period)
    check(saved["inventory"]==old["inventory"],"preview changed frozen inventory")
    saved = save(dict(body,working_text="A corrected manual report."))
    check(saved["recommendations"]==[recommendation],"manual recommendation lost")
    check(Recommendation.objects.filter(decision_id=decision["id"]).count()==1,"duplicated manual action")
    import suggestion_probe
    saved = suggestion_probe.exercise(reviewer,analyst,period,analyst_period,row,editor,item,saved)
    again = save(dict(body,recommendations=[dict(recommendation,body="Reviewed guidance")]))
    check(again["recommendations"]==saved["recommendations"],"autosave dropped source")
    saved = again
    current = api(reviewer,preview,period=period)
    check(not current["issues"] and current["preview_digest"]!=old["preview_digest"],"preview stale")
    notes = root+"/review-notes"
    api(analyst,notes,expected=403,period=analyst_period)
    api(reviewer,notes,expected=403,period=str(uuid4()))
    private = "Internal reviewer note 419"
    comment = dict(action="comment",section_id="summary",body=private)
    def note(value,status=200,key=None,version=None):
        return api(reviewer,notes,value,status,key=key or uuid4(),period=period,version=version or saved["version"])
    note(dict(comment,section_id="absent"),422)
    note(dict(comment,body=" "),422)
    note(comment,409,version=saved["version"]-1)
    key = uuid4()
    posted = note(comment,key=key)
    check(posted==note(comment,key=key),"duplicate note")
    resolution = dict(action="resolve",parent_id=posted["id"],body="Discussed internally.")
    note(dict(resolution,parent_id=str(uuid4())),404)
    note(resolution)
    note(resolution,409)
    history = api(reviewer,notes,period=period)
    check(history["total"]==2 and history["items"][0]["parent_id"]==posted["id"],"missing decision history")
    check(current==api(reviewer,preview,period=period) and private not in str(current),"internal note altered preview")
    check(private not in str(api(reviewer,editor,period=period)),"internal note leaked into editor")

    def issue(view,status=202,key=None):
        payload = {k:view[k] for k in ("preview_digest","template_release")}
        return api(reviewer,root+"/issue",payload,status,period=period,key=key or uuid4(),version=saved["version"])

    issue(old,409)
    arabic = reviewer.get("/api/v1/"+preview, secure=True,
                          headers={"X-Period-ID":period, "Accept-Language":"ar"}).json()
    check(arabic["template_release"]=="assessment-ar-1" and
          arabic["preview_digest"]!=current["preview_digest"], "preview did not bind language")
    issue(dict(current,template_release=arabic["template_release"]),409)
    issue(dict(current,template_release="other"),409)
    current = arabic
    key = uuid4()
    job = issue(current,key=key)
    check(job==issue(current,key=key),"issue replay")
    issue(current,409)
    status = api(reviewer,"jobs/"+job["job_id"],period=period)
    check(status["state"] in {"queued","done"},"publication not tracked")
    until = monotonic()+50
    while monotonic()<until:
        editions = api(reviewer,root+"/versions",period=period)
        if editions["total"]:
            break
        sleep(.3)
    check(editions["total"]==1,"missing report")
    edition = editions["items"][0]
    check(ReportVersion.objects.get(pk=edition["id"]).revision==1,"initial edition")
    url = "/api/v1/"+root+"/file?version_id="
    headers = {"X-Period-ID":period}
    check(reviewer.get(url+str(uuid4()),secure=True,headers=headers).status_code==404,"wrong edition")
    response = reviewer.get(url+edition["id"],secure=True,headers=headers)
    check(response.status_code==200 and "no-store" in response["Cache-Control"] and
          sha256(response.content).hexdigest()==edition["sha256"],"unverified file")
    check(analyst.get(url+edition["id"],secure=True,headers={"X-Period-ID":analyst_period}).status_code==403,
          "analyst received report")
    from io import BytesIO
    from zipfile import ZipFile
    with ZipFile(BytesIO(response.content)) as archive:
        xml = archive.read("word/document.xml")
        check(not any(private.encode() in archive.read(name) for name in archive.namelist()),"internal note leaked in Word")
    check("الملخص التنفيذي".encode() in xml and b"Executive Summary" not in xml,"worker ignored language")
    check(b"Reviewed guidance" in xml and b"Document the owner." not in xml,
          "unreviewed model content in Word")
    import pdf_probe
    pdf_probe.exercise(reviewer,analyst,period,analyst_period,root,edition)
    print("D10.1: manual edit, stale preview, one issued revision and scoped download OK",flush=True)


def revoked(reviewer,case):
    edition = ReportVersion.objects.get(engagement_id=case.split("/")[-1],replaced_at=None)
    url = f"/api/v1/reports/{edition.report_id}/file?version_id={edition.pk}"
    response = reviewer.get(url,secure=True,headers={"X-Period-ID":str(edition.authority.assignment_id)})
    check(response.status_code==404 and not response.content.startswith(b"PK"),"revoked report access")
    pdf_url = f"/api/v1/reports/{edition.report_id}/pdf?version_id={edition.pk}&sha256={'0'*64}"
    result = reviewer.get(pdf_url,secure=True,headers={"X-Period-ID":str(edition.authority.assignment_id)})
    check(result.status_code==404 and not result.content.startswith(b"%PDF-"),"revoked PDF access")
    print("D10.1: authority revocation denied bytes OK",flush=True)
