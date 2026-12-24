"""Fresh, independently authorized evidence after handover, inside the rollback rehearsal."""
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils.timezone import now

from access.models import Engagement
from dictionary_probe import api,check
from remediation.models import FollowupCycle
from reviews.models import ReportVersion


def open_case(write,manager,owner,reviewer,previous):
    scope = previous.scope_version
    body = dict(name="Repair check",reference="QA-repair",dictionary_version_id=next(
        item["id"] for item in api(manager,"dictionaries")["items"] if item["state"]=="published"),
        starts_at=previous.starts_at.isoformat().replace("+00:00","Z"),ends_at=previous.ends_at.isoformat().replace("+00:00","Z"))
    case = write("clients/"+str(previous.client_id)+"/engagements",body)
    path = "engagements/"+case["id"]
    selected = write(path+"/scopes",dict(authorization_id=str(scope.authorization_id),limits=["Office"],
                    exclusions=["Finance"]),version=case["version"])
    activation = dict(scope_id=selected["id"], dictionary_version_id=body["dictionary_version_id"])
    for person in (owner,reviewer):
        user = api(person,"auth/session")["user"]
        data = dict(account_id=user["id"],role=user["role"],reason="Recheck evidence")
        assignment = write(path+"/assignments",data,version=api(manager,path)["version"])
        activation[user["role"]+"_assignment_id"] = assignment["id"]
    write(path+"/activate",activation,200,api(manager,path)["version"])
    return case["id"],activation["analyst_assignment_id"]


def deposit(owner,case,period,reference,coverage):
    stamp = now().isoformat().replace("+00:00","Z")
    data = dict(reference=reference,source="Client",precision_kind="second",observed_at=stamp,observed_zone="UTC",
                coverage=["Office"],completeness=coverage)
    batch = api(owner,"engagements/"+case+"/batches",data,201,period=period,key=uuid4())
    path = "/api/v1/batches/"+batch["id"]+"/receipts"
    content = ('{"approval":"'+reference+'"}\n').encode()
    reply = owner.post(path,{"file":SimpleUploadedFile("repair.jsonl",content)},secure=True,
        headers={"Idempotency-Key":str(uuid4()),"X-Period-ID":period,"X-Expected-Version":"1",
                 "X-CSRFToken":api(owner,"auth/csrf")["csrf_token"]})
    check(reply.status_code==201,"repair receipt rejected")
    return reply.json()["id"]


def exercise(manager,owner,reviewer,write,original,cycle_id):
    old = Engagement.objects.get(pk=original.split("/")[-1])
    edition = ReportVersion.objects.get(engagement=old,replaced_at=None)
    fingerprint = edition.sha256
    case,term = open_case(write,manager,owner,reviewer,old)
    root = "followups/"+cycle_id
    def version():
        return api(manager,root)["version"]
    def period(person):
        return next(row["period_id"] for row in api(person,"followups")["items"] if row["id"]==cycle_id)
    def submit(receipt):
        data = dict(receipt_id=receipt,engagement_id=case,comparison="Customer change record for the confirmed condition")
        return api(owner,root+"/proofs",data,201,period=period(owner),version=version(),key=uuid4())
    def decide(row,result,status=200):
        data = dict(proof_id=row["id"],proof_version=row["version"],receipt_id=row["receipt_id"],
                    outcome=result,reason="Manual review of the cited record")
        return api(reviewer,root+"/verifications",data,status,period=period(reviewer),version=version(),key=uuid4())
    partial = submit(deposit(owner,case,term,"partial","partial"))
    view = api(reviewer,root+"/proofs",period=period(reviewer))["items"][0]
    check(not view["complete"] and view["source_period"],"review scope or coverage missing")
    decide(partial,"verified",409)
    decide(partial,"insufficient")
    check(api(manager,root)["state"]=="in_progress","incomplete receipt closed the cycle")
    ref = deposit(owner,case,term,"confirmed","complete")
    choices = api(owner,root,period=period(owner))["repair_sources"]
    check(any(c["receipt_id"]==ref and c["complete"] for c in choices),"source selector incomplete")
    proof = submit(ref)
    decide(proof,"verified")
    check(api(manager,root)["state"]=="closed","verified record did not close cycle")
    edition.refresh_from_db()
    check(edition.sha256==fingerprint and not edition.replaced_at,"verification changed the report")
    from findings.models import Finding,Occurrence
    from evidence.models import Receipt
    from evidence.custody import vault
    from unittest.mock import patch
    from remediation.models import ReturnDecision
    cycle = FollowupCycle.objects.get(pk=cycle_id)
    later = Receipt.objects.get(pk=deposit(owner,case,term,"returned","complete"))
    # The projection uses engagement-specific finding IDs even when the location matches.
    other = Finding.objects.create(client=old.client,asset=cycle.finding.asset,
        definition_key=cycle.finding.definition_key,location_key=cycle.finding.location_key,
        title=cycle.finding.title,severity=cycle.finding.severity)
    occurrence = Occurrence.objects.create(client=old.client,engagement_id=case,finding=other,
        batch=later.batch,observed_at=later.batch.observed_at,rule_release="test",basis={})
    key = uuid4()
    data = dict(accepted=True,new_occurrence_id=str(occurrence.pk),reason="Matched the approved identity")
    def confirm(token,status=201):
        return api(reviewer,root+"/returns",data,status,period=period(reviewer),version=version(),key=token)
    confirm(uuid4(),409)  # An uncited occurrence cannot reopen the cycle.
    # The worker cannot see uncommitted fixture uploads. Isolate only the applied reading lookup.
    with patch("remediation.verification.source_ids",return_value={later.pk}):
        result = confirm(key)
        check(result==confirm(key),"return replay changed result")
        confirm(uuid4(),409)
    check(ReturnDecision.objects.filter(closed_cycle=cycle,accepted=True).count()==1,"duplicate return")
    reopened = FollowupCycle.objects.get(pk=result["new_cycle_id"])
    check(reopened.number==cycle.number+1 and not reopened.closed_at and reopened.original_due>reopened.starts_at,
          "new cycle invalid")
    edition.refresh_from_db()
    check(edition.sha256==fingerprint and not edition.replaced_at,"return modified the issued edition")
    check(vault().inspect("report",edition.storage_key,fingerprint)[0]=="verified","issued bytes changed")
    print("D11.2: independent proof, partial rejection, closure, return replay and stable edition OK",flush=True)
