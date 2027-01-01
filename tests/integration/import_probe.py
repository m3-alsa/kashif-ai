"""Local client acceptance under the disposable runtime role, with real reader jobs."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch
from time import sleep, monotonic
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connections, transaction
from django.db.models import F
from django.utils import timezone
from access.models import Account, Assignment
from evidence.models import ImportGrant, ProfileVersion
from access_probe import api, check, client


def exercise(write, manager, analyst, case, period, name, data, browser):
    batch = api(analyst, case+"/batches", dict(reference="CLI "+name, source="External",
        coverage=["Office"], precision_kind="second", observed_at="2026-12-01T10:00:00Z",
        observed_zone="UTC", completeness="complete"), 201, period=period, key=uuid4())["id"]
    route = "batches/"+batch+"/import-grants"
    scope = api(manager, route)
    check(scope["external"] and period in [a["period_id"] for a in scope["analysts"]], "analyst not listed")
    fmt = "nmap-xml" if name.endswith(".xml") else "nuclei-jsonl"
    body = dict(period_id=period, format=fmt, minutes=15)
    api(analyst, route, body, 403, period=period, key=uuid4())
    key = uuid4()
    issued = write(route, body, 200, key=key)
    from mcp_probe import HOST
    probe = client()
    response = probe.post("/api/v1/mcp/bridge", dict(**HOST, event="list", resource=None, request_id=str(uuid4())),
        secure=True, content_type="application/json", headers={"Authorization":"Bearer "+issued["token"],
        "X-CSRFToken":api(probe,"auth/csrf")["csrf_token"]})
    check(response.status_code==403,"import capability reached MCP")
    check(issued["token"] and write(route, body, 200, key=key)["token"] is None, "replayed secret")
    grant = ImportGrant.objects.get(pk=issued["id"])
    check(grant.token_digest != issued["token"] and issued["token"] not in str(api(manager, route)), "secret exposed")
    write(route, dict(body, minutes=120), 422)
    write(route, dict(body, batch_id=batch), 422)
    c = client()
    headers = {"Authorization":"Bearer "+issued["token"], "X-CSRFToken":api(c,"auth/csrf")["csrf_token"]}

    def call(path, status=200, *, post=False, file=None, extra=None):
        opts = dict(secure=True, headers={**headers, **(extra or {})})
        url = "/api/v1/"+path
        if file is not None:
            resp = c.post(url, {"file":SimpleUploadedFile(name,file)}, **opts)
        elif post:
            resp = c.post(url, {}, content_type="application/json", **opts)
        else:
            resp = c.get(url, **opts)
        check(resp.status_code==status, f"{path}: expected {status}, got {resp.status_code} {resp.json().get('code')}")
        return resp.json()

    path = "imports/"+str(uuid4())
    check(call("imports/scope")["version"]==1, "batch version")
    with patch("access.api.imports.timezone.now", return_value=timezone.now()+timedelta(minutes=16)):
        call("imports/scope", 403)
    with transaction.atomic():
        account = Assignment.objects.get(pk=period).account_id
        Account.objects.filter(pk=account).update(is_active=False, version=F("version")+1)
        call("imports/scope", 403)
        transaction.set_rollback(True)
    check(manager.get("/api/v1/imports/scope", secure=True, headers=headers).status_code==403, "mixed credentials")
    args = {"X-Batch-ID":batch,"X-Expected-Version":"1","X-Import-Format":fmt,"X-Duplicate-Policy":"ask"}
    call(path+"/upload",403,file=data,extra=dict(args, **{"X-Batch-ID":str(uuid4())}))
    call(path+"/upload",403,file=data,extra=dict(args, **{"X-Import-Format":"another"}))
    barrier = Barrier(2)
    def upload(_):
        try:
            local = client()
            csrf = api(local,"auth/csrf")["csrf_token"]
            barrier.wait(timeout=10)
            response = local.post("/api/v1/"+path+"/upload", {"file":SimpleUploadedFile(name,data)},
                secure=True, headers={**headers, **args, "X-CSRFToken":csrf})
            check(response.status_code==200,"simultaneous upload rejected")
            return response.json()
        finally:
            connections.close_all()
    with ThreadPoolExecutor(max_workers=2) as pool:
        result, replay = pool.map(upload, range(2))
    check(result==replay==call(path+"/upload",file=data,extra=args), "duplicate after concurrent retry")
    check(call(path+"/upload",409,file=data+b"\n",extra=args)["code"]=="key_conflict","changed input")
    other = write(route, body, 200)
    call(path,404,extra={"Authorization":"Bearer "+other["token"]})
    call("receipts/"+result["receipt_id"]+"/file",403)
    call("readings/"+browser["id"]+"/apply",403,post=True,extra={"X-Period-ID":period})
    call(path+"/advance",403,post=True,extra={"X-CSRFToken":""})
    # Inspect the boundary between verified copy and reading. The manager's
    # temporary catalogue changes are visible only inside our test transaction.
    check(call(path+"/advance", post=True)["state"] == "copying", "copy not queued")
    stop = monotonic()+20
    while call(path)["state"] == "copying" and monotonic()<stop:
        sleep(.25)
    check(call(path)["state"] == "uploaded", "copy failed")
    source = fmt.split("-")[0]
    # Full-suite fixtures may have already published other readers. Pause those
    # through the manager API so each transport exercises the same publication.
    paused = []
    for edition in ProfileVersion.objects.select_related("profile").filter(
            profile__source=source, profile__active=True, state="published").exclude(pk=browser["profile_version_id"]):
        paused.append(write("readers/"+str(edition.profile_id),dict(active=False,reason="Isolate CLI comparison"),
                            200,edition.profile.version,"put"))
    with transaction.atomic():
        write("readers", dict(code="test."+source, name="Second", source=source, publish_reason="Test ambiguity"))
        check(call(path+"/advance",409,post=True)["code"]=="reader_ambiguous", "implicit reader choice")
        transaction.set_rollback(True)
    with transaction.atomic():
        reader = ProfileVersion.objects.get(pk=browser["profile_version_id"]).profile
        write("readers/"+str(reader.pk),dict(active=False, reason="Unavailable"),200,reader.version,"put")
        check(call(path+"/advance",409,post=True)["code"]=="reader_unavailable", "disabled reader used")
        transaction.set_rollback(True)
    stop = monotonic()+45
    while monotonic()<stop:
        result = call(path+"/advance",post=True)
        if result["state"] in ("complete","partial","failed"):
            break
        sleep(.3)
    check(result==call(path)==call(path+"/advance",post=True), "unstable import")
    check(result["state"]==browser["state"] and result["outcome"]==browser["outcome"], "channel mismatch")
    check(set(result)=={"operation_id","receipt_id","reading_id","schema_version","state","reason_code","outcome"},
          "unapproved field")
    reads = api(analyst, "receipts/"+result["receipt_id"]+"/readings")["items"]
    check(len(reads)==1 and not reads[0]["applied"] and reads[0]["issues"]==browser["issues"], "automatic decision")
    def facts(row):
        return [(r["locator"],r["normalized"],r["field_sources"]) for r in
                api(analyst,"readings/"+row["id"]+"/observations")["items"]]
    check(facts(reads[0])==facts(browser), "different locators or fields")
    new = "imports/"+str(uuid4())+"/upload"
    check(call(new,409,file=data,extra=args)["code"]=="version_conflict", "stale upload")
    args["X-Expected-Version"]="2"
    new = "imports/"+str(uuid4())+"/upload"
    check(call(new,409,file=data,extra=args)["code"]=="duplicate_receipt", "silent duplicate")
    args["X-Duplicate-Policy"]="reuse"
    check(call(new,file=data,extra=args)["receipt_id"]==result["receipt_id"], "reuse failed")
    check(api(analyst,"batches/"+batch+"/receipts")["total"]==1,"extra receipt")
    terminal(issued["token"], batch, fmt, name, data, result)
    args["X-Duplicate-Policy"]="new"
    deliberate = call("imports/"+str(uuid4())+"/upload",file=data,extra=args)
    check(deliberate["receipt_id"]!=result["receipt_id"],"deliberate receipt reused")
    check(any(g["last_used_at"] for g in api(manager,route)["grants"]), "usage invisible")
    write("import-grants/"+issued["id"]+"/revoke",{},200)
    call(path,403)
    call(path+"/upload",403,file=data,extra=args)
    call(path+"/advance",403,post=True)
    for old in paused:
        write("readers/"+old["id"],dict(active=True,reason="Restore test reader"),200,old["version"],"put")
    print("CLI:",fmt,"ASGI, scope, concurrent replay, reader selection, parity, duplicate, revocation OK",flush=True)
    def previous_period():
        call("imports/scope", 403, extra={"Authorization":"Bearer "+other["token"]})
    return previous_period


@contextmanager
def loopback():
    """The CLI and MCP client use the same temporary HTTP service."""
    import socket
    from threading import Thread

    import uvicorn
    from config.asgi import application

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        sock.listen()
        port = str(sock.getsockname()[1])
        server = uvicorn.Server(uvicorn.Config(application, lifespan="off", proxy_headers=False,
                                               ws="none", access_log=False, log_level="error"))
        thread = Thread(target=server.run, kwargs={"sockets":[sock]}, daemon=True)
        thread.start()
        try:
            yield port
        finally:
            server.should_exit = True
            thread.join(timeout=10)
            check(not thread.is_alive(), "ASGI shutdown")


def terminal(token, batch, fmt, name, data, expected):
    """Use a fresh home and the real CLI/ASGI pair, with no deployment credentials."""
    import json
    from pathlib import Path
    import subprocess
    import sys
    from tempfile import TemporaryDirectory

    script = Path(__file__).resolve().parents[2]/"scripts"/"kashif.py"
    with TemporaryDirectory() as home, loopback() as port:
        path = Path(home)/name
        path.write_bytes(data)
        def invoke(*args):
            run = subprocess.run([sys.executable,"-B",script,*args,"--port",port,"--token-stdin","--json"],
                env={"HOME":home}, input=token+"\n", capture_output=True, text=True, timeout=75)
            check(token not in run.stdout+run.stderr, "exposed credential")
            result = json.loads(run.stdout)
            check(run.returncode==(0 if expected["state"]=="complete" else 3),
                  "CLI failed: "+str(result.get("reason_code")))
            return result
        args = ("import",path,"--batch",batch,"--format",fmt,"--duplicate","reuse")
        result = invoke(*args)
        check(result["receipt_id"]==expected["receipt_id"] and result["reading_id"]!=expected["reading_id"]
              and result["outcome"]==expected["outcome"], "CLI reinterpretation")
        check(result==invoke("status","--operation",result["operation_id"])
              ==invoke(*args,"--operation",result["operation_id"]), "CLI resume")
