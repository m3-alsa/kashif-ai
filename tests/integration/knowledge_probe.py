"""D08.2. Follow the manager's preview through publication, stale replay and reversal."""
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile

from dictionary_probe import api, check, connection, identity
from test_knowledge_csv import HEADER, sample


def exercise():
    with connection.cursor() as cur:
        cur.execute("SELECT current_database(),current_user")
        check(cur.fetchone() == ("kashif_test", "kashif_test_runtime"), "unsafe target")

    owner, period = identity("manager")
    analyst, assigned = identity("analyst")
    reviewer, _ = identity("reviewer")

    def preview(data, expected=201, user=owner, epoch=period):
        file = SimpleUploadedFile("reference.csv", data, content_type="text/csv")
        headers = {"X-Period-ID":epoch, "Idempotency-Key":str(uuid4()),
                   "X-CSRFToken":api(user, "auth/csrf")["csrf_token"]}
        response = user.post("/api/v1/knowledge/previews",
            data=dict(source="KEV", source_release="v1", file=file), secure=True, headers=headers)
        check(response.status_code == expected, f"preview {response.status_code} expected {expected}")
        return response.json()

    def decide(batch, action, status=200, key=None, **extra):
        return api(owner,"knowledge/batches/"+batch["id"]+"/decision",
            dict(action=action,sha256=batch["sha256"],reason="Check reference data",**extra),
            status,period=period,version=batch["version"],key=key or uuid4())

    client = api(owner,"clients",dict(name="Policy lab",reference="POLICY"),201,period=period,key=uuid4())
    path = "clients/"+client["id"]+"/deadline-policies"
    policy = dict(calendar="calendar_days", zone="UTC", effective_at="2026-09-01T00:00:00Z",
                  rules=[dict(severity="critical",days=7)])
    api(analyst,path,expected=403)
    api(owner,path,dict(policy,zone="Unknown/Zone"),422,period=period,key=uuid4())
    api(owner,path,dict(policy,rules=policy["rules"]*2),422,period=period,key=uuid4())
    api(owner,path,dict(policy,rules=[dict(severity="high",days=True)]),422,period=period,key=uuid4())
    for n in (1,2):
        token = uuid4()
        result = api(owner,path,policy,201,period=period,key=token)
        check(result==api(owner,path,policy,201,period=period,key=token),"policy replay")
        check(api(owner,path)["items"][0]["revision"]==n,"policy version")
    preview(sample(),403,analyst,assigned)
    preview(b"id,product\\n1,a",422)
    api(analyst,"knowledge/batches",expected=403)
    seed = (HEADER + "".join(f"CVE-2026-{i},Before,,,Known\n" for i in range(1060,1080))).encode()
    decide(preview(seed),"apply")
    first = preview(sample())
    check([first[k] for k in ("total","additions","updates","duplicates","rejected")]==[100,60,20,15,5],"S29")
    check(api(owner,"knowledge/batches/"+first["id"]+"/rows?limit=100")["total"]==100,"lost rows")
    rows_url = "knowledge/batches/"+first["id"]+"/rows?limit=8"
    page = api(owner,rows_url)
    check([r["ordinal"] for r in page["items"]]==list(range(1,9)), "CSV out of order")
    from urllib.parse import quote
    next_page = rows_url+"&cursor="+quote(page["next_cursor"])
    check(api(owner,next_page)["items"][0]["ordinal"]==9, "CSV cursor skipped a record")
    api(owner,next_page+"&q=reject",expected=400)
    decide(first,"cancel")
    decide(first,"apply",409,acknowledge_exclusions=True)
    check(api(owner,"knowledge/revisions")["total"]==20,"preview changed knowledge")
    a,b = preview(sample()),preview(sample())
    decide(a,"apply",422)
    key = uuid4()
    published = decide(a,"apply",key=key,acknowledge_exclusions=True)
    check(decide(a,"apply",key=key,acknowledge_exclusions=True)==published,"duplicate commit")
    decide(b,"apply",409,acknowledge_exclusions=True)
    check(api(owner,"knowledge/revisions")["total"]==100,"unexpected number of revisions")
    newer = (HEADER+"CVE-2026-1060,Newer,,,Latest\n").encode()
    decide(preview(newer),"apply")
    affected = "knowledge/batches/"+published["id"]+"/rows?q=newer"
    check(api(owner,affected)["total"]==1,"impact preview")
    decide(published,"reverse",409)
    reverse = decide(published,"reverse",preserve_newer=True)
    check(reverse["state"]=="reversed","not reversed")
    check(api(reviewer,"knowledge/revisions")["total"]==180,"incorrect compensating revisions")
    check(preview(newer)["duplicates"]==1,"later change lost")
    check(preview(seed)["duplicates"]==19,"previous values lost")
    proposal = api(analyst,"proposals",dict(category="service",label="Accounting",description="Term"),
                   201,period=assigned,key=uuid4())
    check(api(reviewer,"proposals")["total"]==0,"disclosed proposal")
    path = "proposals/"+proposal["id"]+"/decision"
    api(owner,path,dict(state="accepted",reason="Missing link"),422,period=period,key=uuid4(),version=1)
    api(owner,path,dict(state="rejected",reason="Already covered"),period=period,key=uuid4(),version=1)
    print("D08.2: S29 60/20/15/5, cancel, 80 revisions, stale preview, replay and guarded reversal OK",flush=True)


if __name__ == "__main__":
    exercise()
