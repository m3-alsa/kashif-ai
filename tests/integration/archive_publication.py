"""Create and supersede a real synthetic Word edition across the recovery cutoff."""
from time import monotonic,sleep
from uuid import uuid4
from dictionary_probe import api,check
from workflow.models import Job


def publication(manager,analyst,reviewer,case,period,readings):
    def write(actor,path,body,version,status=201,method="post"):
        return api(actor,path,body,status,period=period if actor==analyst else review,
                   version=version,key=uuid4(),method=method)

    review=api(reviewer,case)["period_id"]
    findings=[]
    for reading in readings:
        root="readings/"+reading
        compare=api(analyst,root+"/comparison",period=period)
        write(analyst,root+"/apply",dict(comparison_id=compare["comparison_id"],accept_partial=False),
              compare["context_version"],200)
        findings.extend(api(analyst,case+"/findings?reading_id="+reading,period=period)["items"])
    policy=next(f for f in findings if f["title"]=="Account policy")
    root="findings/"+policy["id"]
    suffix="?engagement_id="+case.split("/")[-1]
    row=api(analyst,root+suffix,period=period)
    occurrence=api(analyst,root+"/occurrences"+suffix,period=period)["items"][0]
    write(analyst,root+"/decisions",dict(verdict="confirmed",reason="Synthetic office record",
          occurrence_id=occurrence["id"]),row["version"],200)
    saved=write(analyst,case+"/draft",dict(summary="Office review",items=[policy["id"]],
                gaps=["Office records only"]),0,200,"put")
    preview=api(analyst,case+"/preview",period=period)
    issued=write(analyst,case+"/submissions",dict(preview_id=preview["preview_id"]),saved["version"])
    sub="submissions/"+issued["id"]
    decision=write(reviewer,sub+"/decision",dict(snapshot_id=issued["snapshot_id"],accepted=True),issued["number"])
    item=api(reviewer,sub+"/items",period=review)["items"][0]["item_id"]
    report="reports/"+decision["report_id"]

    def edition(correction=None):
        editor=api(reviewer,report+"/editor",period=review)
        data=dict(working_text="Corrected office coverage." if correction else "Original office coverage.",
                  recommendations=[dict(item_id=item,body="Document policy ownership.",provenance="manual")])
        if correction:
            data["correction_id"]=correction["id"]
        result=write(reviewer,report+"/editor",data,editor["version"],200,"put")
        view=api(reviewer,report+"/preview",period=review)
        body={k:view[k] for k in ("preview_digest","template_release")}
        if correction:
            body.update(previous_id=correction["previous_id"],report_version=view["version"])
            job=write(reviewer,"corrections/"+correction["id"]+"/apply",body,result["correction_version"],202)
        else:
            job=write(reviewer,report+"/issue",body,result["version"],202)
        deadline=monotonic()+60
        while monotonic()<deadline:
            state=Job.objects.get(pk=job["job_id"]).state
            if state=="done":
                return api(reviewer,case+"/reports",period=review)["items"][0]
            check(state!="failed","Report operation failed")
            sleep(.3)
        raise AssertionError("Edition timed out")

    first=edition()
    active=api(reviewer,report+"/versions",period=review)["items"][0]
    pdf=api(reviewer,report+"/pdf",dict(version_id=first["current_id"],sha256=active["sha256"]),
            period=review,key=uuid4())
    check(pdf["word_sha256"]==active["sha256"],"Wrong PDF archived")
    def replace():
        correction=api(manager,report+"/corrections",dict(previous_id=first["current_id"],
                       reason="Clarify coverage"),201,version=first["version"],key=uuid4(),
                       period=api(manager,"auth/session")["period_id"])
        second=edition(correction)
        check(second["current_id"]!=first["current_id"],"Correction not applied")
        api(reviewer,report+"/file?version_id="+first["current_id"],expected=404,period=review)
        api(reviewer,report+"/pdf?version_id="+first["current_id"]+"&sha256="+pdf["sha256"],
            expected=404,period=review)
    return replace
