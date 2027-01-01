"""Disposable I01/02. One approved mapped file traced to immutable report and delivery."""
from hashlib import sha256
from io import BytesIO
from time import monotonic, sleep
from uuid import uuid4
from unittest.mock import patch
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from django.db import connection, transaction
from django.utils.timezone import now

from dictionary_probe import api, check
from evidence.contracts import PACKAGES
from evidence.custody import vault
from test_journey_input import DATA, INVALID, OPTIONS
from workflow.models import Job


def specification(options):
    return dict(PACKAGES["mapped_csv"],defaults=[dict(key=k,value=v) for k,v in options.items()])


def publish(write,manager,analyst,case,period):
    key = uuid4()
    proposal = dict(source="mapped_csv",settings=specification(OPTIONS),submit=True)
    route = case+"/reader-proposals"
    row = api(analyst,route,proposal,201,period=period,key=key)
    decision = dict(decision="publish",reason="Three synthetic records and one rejected file verified")
    ref = "reader-proposals/"+row["id"]+"/review"
    approval = uuid4()
    accepted = write(ref,decision,200,row["version"],key=approval)
    check(accepted==write(ref,decision,200,row["version"],key=approval),"reader published twice")
    profile = api(manager,"profiles/"+accepted["published_id"])
    check(profile["state"]=="published" and profile["revision"]==1,"wrong pinned reader")
    return profile


def select(analyst,period,row):
    route = "readings/"+row["id"]
    before = api(analyst,route+"/comparison",period=period)
    body = dict(comparison_id=before["comparison_id"],accept_partial=False)
    key = uuid4()
    def apply(expected=200):
        return api(analyst,route+"/apply",body,expected,version=before["context_version"],period=period,key=key)
    check(apply()==apply(),"application replay created another decision")
    return apply


def confirm(analyst,reviewer,other,case,period,reading):
    route = case+"/findings?severity=high&order=title&limit=1"
    first = api(analyst,route,period=period)
    check(first["total"]==2 and first["next_cursor"],"filtered count")
    second = api(analyst,route+"&cursor="+first["next_cursor"],period=period)
    chosen = first["items"]+second["items"]
    check(not second["next_cursor"] and [r["title"] for r in chosen]==["Access review","Change review"],
          "stable ordered result changed")
    check(all(r["source"]==OPTIONS["tool"] and r["severity"]=="high" for r in chosen),"mapped attribution")
    check(api(reviewer,case+"/findings")["total"]==3,"approved findings missing")
    api(other,case+"/findings",expected=404)
    suffix = "?engagement_id="+case.split("/")[-1]
    for item in chosen:
        ref = "findings/"+item["id"]
        occurrence = api(analyst,ref+"/occurrences"+suffix,period=period)["items"][0]
        check(all(s["reading_id"]==reading["id"] for s in occurrence["sources"]),"foreign data in occurrence")
        body = dict(verdict="confirmed",reason="Reviewed the cited record",occurrence_id=occurrence["id"])
        api(analyst,ref+"/decisions",body,period=period,key=uuid4(),version=item["version"])
    filtered = api(analyst,case+"/findings?verdict=confirmed&severity=high&order=title",period=period)
    check([f["id"] for f in filtered["items"]]==[r["id"] for r in chosen],"confirmed selection changed")
    return [r["id"] for r in chosen]


INVENTORY = b"""<nmaprun><host><status state="up"/><address addr="192.0.2.10"/>
<ports><port protocol="tcp" portid="443"><state state="open"/><service name="https"/></port>
<port protocol="tcp" portid="22"><state state="closed"/></port></ports></host></nmaprun>"""
NATIVE = b'{"template-id":"sample","matched-at":"https://192.0.2.10/","info":{"name":"Native review","severity":"low"}}\n'
LINES = NATIVE*2 + b'{"template-id":"broken","matched-at":"https://[invalid"}\n'


def native_files(analyst,reviewer,other,case,period,deposit,submit,wait,publish_reader):
    for source,name,data,state,counts in (
        ("nmap","office.xml",INVENTORY,"complete",(2,0,1,0)),
        ("nuclei","office.jsonl",LINES,"partial",(1,1,0,1)),
    ):
        batch = api(analyst,case+"/batches",dict(reference=name,source=source,coverage=["Office"],
            precision_kind="unknown",missing_reason="Saved export",completeness="unknown"),201,period=period,key=uuid4())
        receipt = deposit(name,data,1,batch)
        profile = publish_reader(source,"native."+source,source=="nuclei")
        row = wait(receipt,submit(receipt,profile),state)
        route = "readings/"+row["id"]
        api(other,route+"/comparison",expected=404)
        preview = api(analyst,route+"/comparison",period=period)
        expected = dict(zip(("unique","repeated","context","rejected"),counts,strict=True))
        check(preview["outcome"]==expected,"incorrect preview counts")
        body = dict(comparison_id=preview["comparison_id"],accept_partial=state=="partial")
        if state=="partial":
            check(row["issues"][0]["path"]=="line 3","missing rejected line")
            api(analyst,route+"/apply",body,422,version=1,period=period,key=uuid4())
            body["reason"]="Keep cited valid lines"
            with patch("evidence.readings.project",return_value=None):
                denied = api(analyst,route+"/apply",body,409,version=1,period=period,key=uuid4())
            check(denied["issues"][0]["code"]=="projection_mismatch","projection loss undetected")
            interrupted = api(analyst,receipt+"/readings")["items"][0]
            check(not interrupted["applied"] and interrupted["context_version"]==1,"partial approval leaked")
        api(reviewer,route+"/apply",body,403,version=1,period=api(reviewer,case)["period_id"],key=uuid4())
        key = uuid4()
        def approve():
            return api(analyst,route+"/apply",body,period=period,version=1,key=key)
        check(approve()==approve(),"duplicate application")
        applied = api(reviewer,receipt+"/readings")["items"][0]
        check(applied["applied"] and applied["outcome"]==expected,"unreconciled import")
    rows = api(analyst,case+"/findings?reading_id="+row["id"],period=period)
    check(rows["total"]==1,"repeated lines became duplicate findings")
    item = rows["items"][0]
    ref = "findings/"+item["id"]
    occurrence = api(analyst,ref+"/occurrences?engagement_id="+case.split("/")[-1],period=period)["items"][0]
    api(analyst,ref+"/decisions",dict(verdict="confirmed",reason="Checked both sources",occurrence_id=occurrence["id"]),
        period=period,key=uuid4(),version=item["version"])
    return item["id"]


def accept(analyst,reviewer,case,period,review_period,ids,reading,observations):
    plan = dict(summary="Saved office results",items=ids,gaps=["One rejected file excluded"])
    draft = api(analyst,case+"/draft",plan,period=period,key=uuid4(),method="put",version=0)
    preview = api(analyst,case+"/preview",period=period)
    check(not preview["issues"] and [r["id"] for r in preview["selected"]]==ids,"unexpected selection")
    body = dict(preview_id=preview["preview_id"])
    token = uuid4()
    def send(expected=201):
        return api(analyst,case+"/submissions",body,expected,period=period,key=token,version=draft["version"])
    issued = send()
    check(issued==send(),"duplicate submission")
    route = "submissions/"+issued["id"]
    frozen = api(reviewer,route+"/items",period=review_period)["items"]
    overview = api(reviewer,route,period=review_period)["overview"]
    check(len(frozen)==3 and [r["title"] for r in frozen]==["Access review","Change review","Native review"],"snapshot drift")
    check(overview["findings"]==overview["occurrences"]==3 and len(overview["receipts"])==3 and overview["services"]==1,"wrong counts")
    check({r["sha256"] for r in overview["receipts"]}=={sha256(raw).hexdigest() for raw in (DATA,INVENTORY,LINES)},
          "missing native inventory or findings receipt")
    check({s["locator"].split(" / ")[0] for s in frozen[-1]["evidence"]}=={"line 1","line 2"},"lineage drift")
    file = next(r for r in overview["receipts"] if r["id"]==reading["receipt_id"])
    check(file["sha256"]==sha256(DATA).hexdigest() and file["id"]==reading["receipt_id"],"wrong evidence")
    for row,obs in zip(frozen[:2],[observations[0],observations[2]],strict=True):
        values = {p["key"]:p["value"] for p in row["values"]}
        check(values["severity"]=="high" and values["verdict"]=="confirmed","frozen attributes changed")
        check(row["evidence"] and all(s["observation_id"]==obs["id"] and s["reading_id"]==reading["id"]
              and s["receipt_id"]==file["id"] and s["job_id"]==reading["job_id"] for s in row["evidence"]),
              "evidence lineage lost")
        check(any(s["locator"]==obs["locator"]+" / title" for s in row["evidence"]),"wrong record location")
    result = api(reviewer,route+"/decision",dict(accepted=True,snapshot_id=issued["snapshot_id"]),
                 201,key=uuid4(),period=review_period,version=issued["number"])
    return "reports/"+result["report_id"],route,frozen,send


def settle(job,state):
    end = monotonic()+60
    while monotonic()<end:
        if Job.objects.get(pk=job["job_id"]).state==state:
            return
        sleep(.25)
    raise AssertionError("Word worker did not settle as "+state)


def issue_word(reviewer,period,root,frozen):
    editor = api(reviewer,root+"/editor",period=period)
    notes = [dict(item_id=item["item_id"],body="Record reviewer approval.",provenance="manual") for item in frozen]
    work = dict(working_text="Reviewed office controls and limitations.",recommendations=notes,document=editor["document"])
    saved = api(reviewer,root+"/editor",work,period=period,key=uuid4(),method="put",version=editor["version"])
    api(reviewer,root+"/editor",dict(work,working_text="Stale edit"),409,
        period=period,key=uuid4(),method="put",version=editor["version"])
    check(api(reviewer,root+"/editor",period=period)["working_text"]==work["working_text"],"silent overwrite")
    note = dict(action="comment",section_id="summary",body="private-internal-418")
    api(reviewer,root+"/review-notes",note,period=period,key=uuid4(),version=saved["version"])
    preview = api(reviewer,root+"/preview",period=period)
    check(not preview["issues"] and preview["version"]==saved["version"],"preview mismatch")
    payload = {k:preview[k] for k in ("template_release","preview_digest")}
    def issue(key):
        return api(reviewer,root+"/issue",payload,202,period=period,key=key,version=saved["version"])

    # A worker interrupted after file creation must not publish partial bytes or overwrite them.
    failed_key = uuid4()
    with transaction.atomic():
        first = issue(failed_key)
        effect = Job.objects.get(pk=first["job_id"]).effect_key
        vault().put("report",effect,b"Interrupted synthetic publication")
    settle(first,"failed")
    check(issue(failed_key)==first and api(reviewer,root+"/versions",period=period)["total"]==0,
          "failed publication replayed an effect")
    key = uuid4()
    job = issue(key)
    settle(job,"done")
    check(issue(key)==job,"Word request replay changed job")
    result = api(reviewer,root+"/versions",period=period)
    check(result["total"]==1,"duplicate or missing edition")
    edition = result["items"][0]
    response = reviewer.get("/api/v1/"+root+"/file?version_id="+edition["id"],secure=True,
                            headers={"X-Period-ID":period})
    check(response.status_code==200 and sha256(response.content).hexdigest()==edition["sha256"],"Word digest")
    with ZipFile(BytesIO(response.content)) as file:
        doc = ET.fromstring(file.read("word/document.xml"))
    text = "".join(doc.itertext())
    check(sha256(INVENTORY).hexdigest() in text and sha256(LINES).hexdigest() in text and "443" in text
          and "/nmaprun/host[1]/ports/port[1]" in text and "/nmaprun/host[1]/ports/port[2]" not in text,
          "missing inventory and native receipt fingerprints in Word")
    check("Evidence methodology" in text and "Imported" in text, "missing frozen provenance")
    check(all(item["title"] in text for item in frozen) and sha256(DATA).hexdigest() in text,"Word evidence drift")
    check(not any(value in text for value in ("hidden-source","private-internal-418","Backup review","Invalid review")),
          "Word leaked excluded content")
    check(all(s["locator"] in text for item in frozen for s in item["evidence"]),"missing citation in Word")
    return edition


def deliver(write,manager,analyst,reviewer,period,review_period,case,root,edition,delivery):
    pdf = root+"/pdf"
    selection = dict(version_id=edition["id"],sha256=edition["sha256"])
    key = uuid4()
    def prepare(status=200):
        return api(reviewer,pdf,selection,status,period=review_period,key=key)
    api(analyst,pdf,selection,403,period=period,key=uuid4())
    result = prepare()
    check(result==prepare() and result["word_sha256"]==edition["sha256"],"wrong Word source or PDF replay")
    def download(digest,expected=200):
        route = "/api/v1/"+pdf+"?version_id="+edition["id"]+"&sha256="+digest
        response = reviewer.get(route,secure=True,headers={"X-Period-ID":review_period})
        check(response.status_code==expected,"PDF availability")
        if expected==200:
            check(response.content.startswith(b"%PDF-") and sha256(response.content).hexdigest()==digest
                  and len(response.content)==result["bytes"],"corrupt PDF")
        else:
            check(not response.content.startswith(b"%PDF-"),"released bytes on denial")
    download("0"*64,409)
    download(result["sha256"])
    session = api(manager,"auth/session")["period_id"]
    report = api(manager,case+"/reports",period=session)["items"][0]
    stamp = now().isoformat().replace("+00:00","Z")
    data = dict(recipient_ref="A",authorization_id=delivery["id"],requested_at=stamp,available_at=stamp,
                received_at=stamp,receipt_ref="I01-R1",sha256=edition["sha256"],pdf_sha256=result["sha256"],
                report_version_id=edition["id"])
    ticket = uuid4()
    route = root+"/deliveries"
    write(route,dict(data,pdf_sha256="0"*64),409,report["version"])
    receipt = write(route,data,201,report["version"],key=ticket)
    check(receipt==write(route,data,201,report["version"],key=ticket)
          and api(manager,route)["total"]==1,"duplicate delivery")
    def revoked():
        prepare(404)
        download(result["sha256"],404)
    return revoked


def change_reader(write,manager,analyst,reviewer,period,profile,receipt,reading,case,submit,wait):
    reader = next(row for row in api(manager,"readers?limit=100")["items"] if row["id"]==profile["profile_id"])
    options = dict(OPTIONS)
    options["level_medium"] = options.pop("level_high")
    draft = write("readers/"+reader["id"]+"/versions",specification(options),version=reader["version"])
    ref = "profiles/"+draft["id"]+"/transition"
    updated = write(ref,dict(state="published",reason="Revised office scale"),200,draft["version"])
    old = api(manager,"profiles/"+profile["id"])
    check(updated["revision"]==2 and old["state"]=="retired" and old["defaults"]==profile["defaults"],
          "reader update rewrote history")
    submit(receipt,profile,status=409)
    replacement = wait(receipt,submit(receipt,updated,reading["context_id"]),"complete")
    check(api(reviewer,case+"/findings?severity=high")["total"]==2,"unapproved reinterpretation went live")
    select(analyst,period,replacement)
    check(api(reviewer,case+"/findings?severity=medium")["total"]==2,"revised mapping was not applied")
    rows = api(reviewer,receipt+"/readings")["items"]
    check(len(rows)==2 and next(item for item in rows if item["id"]==reading["id"])["profile_version_id"]==profile["id"],
          "old evidence pin changed")
    next_row = wait(receipt,submit(receipt,updated,reading["context_id"]),"complete")
    pending = "readings/"+next_row["id"]
    diff = api(analyst,pending+"/comparison",period=period)
    write(ref,dict(state="revoked",reason="Trust withdrawn"),200,updated["version"])
    api(analyst,pending+"/apply",dict(comparison_id=diff["comparison_id"],accept_partial=False),
        409,period=period,key=uuid4(),version=diff["context_version"])
    submit(receipt,updated,status=409)
    check(api(analyst,receipt+"/readings")["total"]==3,"withdrawal permitted another reading")


def exercise(write,manager,analyst,reviewer,other,case,period,assign,permit,delivery,deposit,submit,wait,publish_reader):
    with connection.cursor() as cur:
        cur.execute("SELECT current_database(),current_user")
        check(cur.fetchone()==("kashif_test","kashif_test_runtime"),"disposable test project required")
    review_period = api(reviewer,case)["period_id"]
    profile = publish(write,manager,analyst,case,period)
    bad = deposit("invalid.csv",INVALID,1)
    failed = wait(bad,submit(bad,profile),"failed")
    check(failed["issues"][0]["path"]=="record 5 / risk" and not failed["applied"],"lost rejected record")
    check(api(analyst,"readings/"+failed["id"]+"/observations")["total"]==0,"partial failure exposed rows")
    receipt = deposit("approved.csv",DATA,2)
    reading = wait(receipt,submit(receipt,profile),"complete")
    check(reading["count"]==3 and not reading["issues"] and reading["profile_version_id"]==profile["id"],
          "wrong interpretation")
    route = "readings/"+reading["id"]+"/observations"
    observations = api(analyst,route)["items"]
    check([o["locator"] for o in observations]==["record 2","record 3","record 4"],"record locations")
    check(api(reviewer,case+"/findings")["total"]==0,"findings before approval")
    replay = select(analyst,period,reading)
    ids = confirm(analyst,reviewer,other,case,period,reading)
    ids.append(native_files(analyst,reviewer,other,case,period,deposit,submit,wait,publish_reader))
    root,approved,frozen,send = accept(analyst,reviewer,case,period,review_period,ids,reading,observations)
    edition = issue_word(reviewer,review_period,root,frozen)
    revoked = deliver(write,manager,analyst,reviewer,period,review_period,case,root,edition,delivery)
    print("I01: 1 proposal, 1 rejected file, 3 mapped records, Nmap inventory, Nuclei duplicate and rejected lines, 3 findings, 1 Word/PDF pair, 3 receipts OK",flush=True)

    change_reader(write,manager,analyst,reviewer,period,profile,receipt,reading,case,submit,wait)
    check(api(reviewer,approved+"/items",period=review_period)["items"]==frozen,"frozen evidence changed")
    check(api(reviewer,route)["items"]==observations,"old raw observations changed")
    check(api(reviewer,root+"/versions",period=review_period)["items"]==[edition],"published edition changed")
    assign(other)
    replay(404)
    send(404)
    api(analyst,case+"/findings",period=period,expected=404)
    returned = assign(analyst)
    check(returned["id"]!=period,"old period reused")
    replay(403)
    send(403)
    write("authorizations/"+permit["id"]+"/revoke",dict(reason="End of test mandate"),200,permit["version"])
    revoked()
    api(reviewer,root+"/review-notes",expected=404,period=review_period)
    print("I02: stale edit, interrupted Word, version update, withdrawal, handoff, replay and mandate checks OK",flush=True)
