"""Seed the guarded browser probe via normal APIs using two synthetic saved reports."""
from datetime import timedelta
from hashlib import sha256
import json
from secrets import token_urlsafe
from time import monotonic, sleep
from uuid import uuid4
from types import SimpleNamespace

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from dictionary_probe import Account, api, check, client, term
from evidence.contracts import PACKAGES


def actor(role, login):
    password = token_urlsafe()
    user = Account.objects.create_user(login, login, role, password)
    user.must_change_password = False
    user.version += 1
    user.save(update_fields=["must_change_password", "version"])
    c = client()
    session = api(c, "auth/login", dict(login=login, password=password))
    return c, session["period_id"], dict(login=login, password=password, id=str(user.pk))


def queue_copy(analyst, period, batch_id, version, indices):
    """The same title occurs on different lines in identically named files."""
    data = "".join(json.dumps({
        "template-id": f"demo-{i}", "matched-at": f"https://office.example/report/{i}",
        "info": {"name": f"Office record {i}", "severity": "medium"},
    }) + "\n" for i in indices).encode()
    response = analyst.post(f"/api/v1/batches/{batch_id}/receipts",
        {"file": SimpleUploadedFile("office.jsonl", data)}, secure=True,
        headers={"Idempotency-Key": str(uuid4()), "X-Period-ID": period, "X-Expected-Version": str(version),
                 "X-CSRFToken": api(analyst, "auth/csrf")["csrf_token"]})
    check(response.status_code == 201, f"fixture admission {response.status_code}")
    receipt = response.json()
    ref = "receipts/" + receipt["id"]
    job = api(analyst, ref+"/copies", {"reason": "Inspect"}, 202, period=period, key=uuid4())
    check(receipt["sha256"] == sha256(data).hexdigest(), "deposit digest")
    return receipt, job["job_id"]


def deposit(analyst, period, batch_id, version, indices):
    receipt, _ = queue_copy(analyst, period, batch_id, version, indices)
    ref = "receipts/" + receipt["id"]
    end = monotonic()+30
    while monotonic() < end:
        if any(i["copy_kind"] == "working" and i["outcome"] == "verified"
               for i in api(analyst, ref+"/integrity")["items"]):
            return dict(id=receipt["id"], number=receipt["number"], digest=receipt["sha256"],
                        line=indices.index(0)+1)
        sleep(.25)
    raise AssertionError("copy unavailable")


def office():
    manager, session, owner = actor("manager", "office-manager")
    analyst, _, first = actor("analyst", "office-first")
    _, _, second = actor("analyst", "office-next")
    reviewer_client, _, reviewer = actor("reviewer", "office-review")

    def write(route, data, status=201, version=None):
        return api(manager, route, data, status, period=session, key=uuid4(), version=version)

    reason = {"reason": "Office rehearsal"}
    dictionary = write("dictionaries", reason)
    route = "dictionaries/"+dictionary["id"]
    write(route+"/entries", term("Service"), version=1)
    write(route+"/publish", reason, 200, 2)
    reader = write("readers", dict(code="qa.handoff", name="Office", source="nuclei"))
    revision = write("readers/"+reader["id"]+"/versions", PACKAGES["nuclei"], version=reader["version"])
    profile = write("profiles/"+revision["id"]+"/transition", dict(reason, state="published"),
                    200, revision["version"])

    now = timezone.now()

    def stamp(days):
        return (now + timedelta(days=days)).isoformat().replace("+00:00", "Z")

    customer = "clients/"+write("clients", dict(name="Office", reference="QA"))["id"]
    permit = write(customer+"/authorizations", dict(contract_ref="REF", grantor="Board", purpose="assessment",
                   scope=["Office"], starts_at=stamp(-2), ends_at=stamp(3)))
    def engagement(reference):
        return activate(manager, write, stamp, customer, permit, dictionary, first, reviewer, reference)

    return SimpleNamespace(manager=manager, analyst=analyst, review=reviewer_client, session=session,
                           owner=owner, first=first, second=second, reviewer=reviewer, customer=customer,
                           permit=permit, profile=profile, activate=engagement)


def prepare(*, races=False):
    team = office()

    def engagement(reference):
        return stage(team.analyst, team.profile, *team.activate(reference), confirm=races)

    submitted = engagement("E")
    if races:
        pending = engagement("P")
        return (team.manager, team.review, team.session, team.first, team.second, team.reviewer,
                team.customer, team.permit, submitted, pending)
    return dict(manager=team.owner, analyst=team.first, replacement=team.second, reviewer=team.reviewer, **submitted)


def activate(manager, write, stamp, customer, permit, dictionary, first, reviewer, reference):
    reason = {"reason": "Office rehearsal"}
    case = write(customer+"/engagements", dict(name="Review", reference=reference, starts_at=stamp(-1),
                 ends_at=stamp(1), dictionary_version_id=dictionary["id"]))
    path = "engagements/"+case["id"]

    def update(action, data, status=201):
        return write(path+"/"+action, data, status, api(manager, path)["version"])

    scope = update("scopes", dict(authorization_id=permit["id"], limits=["Office"], exclusions=["Finance"]))
    period = update("assignments", dict(reason, account_id=first["id"], role="analyst"))["id"]
    review = update("assignments", dict(reason, account_id=reviewer["id"], role="reviewer"))["id"]
    update("activate", dict(scope_id=scope["id"], dictionary_version_id=dictionary["id"],
           analyst_assignment_id=period, reviewer_assignment_id=review), 200)

    return case, period, review


def stage(analyst, profile, case, period, review, *, confirm):
    path = "engagements/"+case["id"]

    def read(route):
        return api(analyst, route, period=period)

    def send(route, data, status=201, version=None, method="post"):
        return api(analyst, route, data, status, version=version, period=period, key=uuid4(), method=method)

    batch = send(path+"/batches", dict(reference="Readings", source="Saved reports", precision_kind="unknown",
                 missing_reason="External", coverage=["Office"], completeness="partial"))
    receipts = [deposit(analyst, period, batch["id"], 1, list(range(24))),
                deposit(analyst, period, batch["id"], 2, [*range(24, 48), 0])]
    rows = [dict(row_id=str(uuid4()), source="nuclei", profile_version_id=profile["id"],
                 inputs=[dict(role="primary", receipt_id=r["id"])]) for r in receipts]
    task = send(path+"/tasks", dict(name="Office evidence", policy="continue_independent",
                                     rows=rows, dependencies=[]))
    route = "tasks/"+task["id"]
    plan = read(route+"/preflight")
    check(not plan["issues"], str(plan["issues"]))
    send(route+"/confirm", dict(pins=plan["pins"]), 202, task["version"])
    end = monotonic()+100
    while monotonic() < end:
        state = read(route+"/monitor")["state"]
        if state in ("completed", "failed", "partial", "waiting"):
            break
        sleep(.5)
    check(state == "completed", state)
    operations = read(path+"/operations?limit=100")["items"]
    check(len(operations) == 2, "expected two processed reports")
    for op in operations:
        receipt = next(r for r in receipts if r["id"] == op["receipt_ids"][0])
        receipt.update(reading=op["reading_id"], attempt=op["attempt_id"], position=op["position"])
        reading = "readings/"+op["reading_id"]
        diff = read(reading+"/comparison")
        send(reading+"/apply", dict(comparison_id=diff["comparison_id"], accept_partial=False),
             200, diff["context_version"])
    findings = read(path+"/findings?limit=100")
    check(findings["total"] == 48, f"unexpected number of findings {findings['total']}")
    selected = next(row for row in findings["items"] if row["title"] == "Office record 0")
    started = monotonic()
    appearances = read("findings/"+selected["id"]+"/occurrences?engagement_id="+case["id"])
    check(appearances["total"] == 1, "same batch was counted twice")
    sources = appearances["items"][0]["sources"]
    check({s["receipt_id"] for s in sources} == {r["id"] for r in receipts}, "source lost")
    print(f"S27: same-batch sources verified in {monotonic()-started:.2f}s", flush=True)
    if confirm and selected["verdict"] != "confirmed":
        send("findings/"+selected["id"]+"/decisions",
             dict(verdict="confirmed", reason="Office evidence", occurrence_id=appearances["items"][0]["id"]),
             200, selected["version"])
    saved = send(path+"/draft", dict(summary="Office review", items=[selected["id"]],
                 gaps=["Office only"]), 200, 0, "put")
    preview = read(path+"/preview")
    check(not preview["issues"], str(preview["issues"]))
    issued = send(path+"/submissions", dict(preview_id=preview["preview_id"]), 201, saved["version"])
    print("S35: two files, 49 records, 48 findings, submitted frozen review", flush=True)
    return dict(case=case["id"], period=period, review=review, receipts=receipts, version=issued["id"],
                snapshot=issued["snapshot_id"])
