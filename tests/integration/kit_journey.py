"""An offline reader kit journey. Reuse these same files in the disposable recovery drill."""
from datetime import timedelta
import json
from pathlib import Path
import sys
from time import monotonic,sleep
from uuid import uuid4

from dictionary_probe import api,check,identity,term
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils.timezone import now

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"scripts"))
from reader_kit import contents


def exercise(manager,period,analyst):
    files=contents()
    reviewer,_=identity("reviewer")
    def write(path,body,version=None,expected=201):
        return api(manager,path,body,expected,period=period,key=uuid4(),version=version)
    reason=dict(reason="Office rehearsal")
    dictionary=write("dictionaries",reason)
    terms="dictionaries/"+dictionary["id"]
    write(terms+"/entries",term("Service"),1)
    write(terms+"/publish",reason,2,200)
    client=write("clients",dict(name="Training lab",reference="KIT"))
    start=(now()-timedelta(days=1)).isoformat().replace("+00:00","Z")
    end=(now()+timedelta(days=1)).isoformat().replace("+00:00","Z")
    base="clients/"+client["id"]
    grant=write(base+"/authorizations",dict(contract_ref="KIT",grantor="Office",purpose="assessment",
        starts_at=start,ends_at=end,scope=["Office"]))
    case=write(base+"/engagements",dict(name="Synthetic office",reference="KIT",starts_at=start,
        ends_at=end,dictionary_version_id=dictionary["id"]))
    path="engagements/"+case["id"]
    def current():
        return api(manager,path)["version"]
    scope=write(path+"/scopes",dict(authorization_id=grant["id"],limits=["Office"],exclusions=[]),current())
    def assign(actor):
        user=api(actor,"auth/session")["user"]
        return write(path+"/assignments",dict(account_id=user["id"],role=user["role"],**reason),current())["id"]
    active=assign(analyst)
    activation=dict(analyst_assignment_id=active,reviewer_assignment_id=assign(reviewer),
                    scope_id=scope["id"],dictionary_version_id=dictionary["id"])
    write(path+"/activate",activation,current(),200)
    def create(url,data,expected=201,version=None):
        return api(analyst,url,data,expected,period=active,key=uuid4(),version=version)
    batch=create(path+"/batches",dict(reference="DEMO-01",source="Synthetic reader kit",precision_kind="unknown",
        missing_reason="Offline examples without a collection time",coverage=["Synthetic office examples only"],
        completeness="complete"))
    rows=[]
    for i,source in enumerate(("nmap","nuclei")):
        reader=write("readers",dict(name=source,code=source,source=source))
        spec=json.loads(files[f"profiles/{source}.json"])
        revision=write("readers/"+reader["id"]+"/versions",spec,reader["version"])
        write("profiles/"+revision["id"]+"/transition",dict(state="published",**reason),revision["version"],200)
        name="office."+spec["format"]
        response=analyst.post("/api/v1/batches/"+batch["id"]+"/receipts",
            {"file":SimpleUploadedFile(name,files["inputs/"+name])},secure=True,
            headers={"Idempotency-Key":str(uuid4()),"X-Period-ID":active,"X-Expected-Version":str(batch["version"]+i),
                     "X-CSRFToken":api(analyst,"auth/csrf")["csrf_token"]})
        check(response.status_code==201,"Failed to deposit "+name)
        receipt=response.json()["id"]
        job=create("receipts/"+receipt+"/copies",reason,202)
        until=monotonic()+40
        while api(analyst,"jobs/"+job["job_id"],period=active)["state"]!="done":
            check(monotonic()<until,"Copy preparation failed")
            sleep(.3)
        rows.append(dict(row_id=str(uuid4()),source=source,profile_version_id=revision["id"],
                         inputs=[dict(role="primary",receipt_id=receipt)],overrides=[]))
    started=monotonic()
    task=create(path+"/tasks",dict(name="Office file review",policy="wait",rows=rows,dependencies=[]))
    saved=monotonic()
    url="tasks/"+task["id"]
    plan=api(analyst,url+"/preflight",period=active)
    check(not plan["issues"] and len(plan["pins"])==2,"Blocked task")
    create(url+"/confirm",dict(pins=plan["pins"]),202,task["version"])
    accepted=monotonic()
    while True:
        state=api(analyst,url+"/monitor",period=active)["state"]
        if state=="completed":
            break
        check(monotonic()-accepted<90 and state not in ("waiting","failed","partial"),"Task "+state)
        sleep(.5)
    readings=[]
    for pin in plan["pins"]:
        op=api(reviewer,"operations/"+pin["operation_id"])
        readings.append(op["reading_id"])
        check(op["reading_id"] and op["receipt_ids"]==pin["receipt_ids"],"Lost reader evidence")
    print("D12.3: manager profiles, two deposits, copies, confirmed task, reviewer readings OK",
          f"save {saved-started:.2f}s, confirmed to observed {monotonic()-accepted:.2f}s",flush=True)
    return reviewer,path,active,readings
