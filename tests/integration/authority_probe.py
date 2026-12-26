"""S28: exercise real concurrent requests on the restricted disposable PostgreSQL role."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import timedelta
from hashlib import sha256
from queue import Queue
from time import monotonic, sleep
from unittest.mock import patch
from uuid import uuid4

from access_probe import AuditEvent, api, check, client, connection, settings
from django.db import DatabaseError, connections, transaction
from django.utils.timezone import now

from access.models import DecisionContext, RequestRecord
from handoff_probe import actor, prepare
from reviews.models import ReviewDecision, Report


def overlap(name, change, *requests):
    """Commit only when PostgreSQL confirms that every contender is waiting on this transaction."""
    started = Queue()

    def compete(operation):
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    started.put(cursor.fetchone()[0])
                return operation()
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=len(requests)) as pool:
        with transaction.atomic():
            result = change()
            futures = [pool.submit(compete, fn) for fn in requests]
            waiting = {started.get(timeout=10) for _ in futures}
            with connection.cursor() as cursor:
                deadline = monotonic()+15
                while waiting and monotonic() < deadline:
                    for pid in tuple(waiting):
                        cursor.execute("SELECT pg_backend_pid() = ANY(pg_blocking_pids(%s))", [pid])
                        if cursor.fetchone()[0]:
                            waiting.remove(pid)
                    if waiting:
                        for future in futures:
                            if future.done():
                                future.result()
                                raise AssertionError(name+" completed before authority commit")
                        sleep(.04)
            check(not waiting, name+" did not overlap")
        for future in futures:
            future.result(timeout=30)
    print("S28 overlap verified:", name, flush=True)
    return result


def audit_failure(operation):
    """An unavailable audit sink must not leave a decision, request receipt, or response bytes."""
    from access.api import views
    record = views.access_event

    def fail(ref, action, result, *args, **kwargs):
        if result == "allowed" and action != "csrf":
            raise DatabaseError("S28 injected audit failure")
        return record(ref, action, result, *args, **kwargs)

    with patch.object(views, "access_event", fail):
        operation()


def audit(action, actor_id, result, *, target=None, ref=None):
    rows = AuditEvent.objects.filter(action=action, actor_id=actor_id, result=result)
    if target:
        rows = rows.filter(object_ref=target)
    if ref:
        rows = rows.filter(request_ref=ref)
    return rows.get()


def publish(reviewer, period, scope, report):
    root = "reports/"+report
    editor = api(reviewer, root+"/editor", period=period)
    item = api(reviewer, "submissions/"+scope["version"]+"/items", period=period)["items"][0]
    guidance = dict(item_id=item["item_id"], body="Review the evidence.", provenance="manual")
    saved = api(reviewer, root+"/editor", dict(working_text="Office case", recommendations=[guidance]),
                method="put", version=editor["version"], period=period, key=uuid4())
    preview = api(reviewer, root+"/preview", period=period)
    check(not preview["issues"], str(preview["issues"]))
    data = {key: preview[key] for key in ("preview_digest", "template_release")}
    api(reviewer, root+"/issue", data, 202, version=saved["version"], period=period, key=uuid4())
    deadline = monotonic()+60
    while monotonic() < deadline:
        versions = api(reviewer, root+"/versions", period=period)["items"]
        if versions:
            return "/api/v1/"+root+"/file?version_id="+versions[0]["id"], versions[0]
        sleep(.3)
    raise AssertionError("Report worker did not publish")


def main():
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(), current_user")
        check(settings.ENVIRONMENT == "test" and cursor.fetchone() == ("kashif_test", "kashif_test_runtime"),
              "Disposable test project required")
    manager, reviewer, session, first, second, person, customer, permit, case, pending = prepare(races=True)
    _, _, substitute = actor("reviewer", "office-substitute")
    other, other_session, peer = actor("manager", "office-peer")
    owner = api(manager, "auth/session")["user"]["id"]
    path = "engagements/"+case["case"]
    reason = {"reason": "S28 handoff"}

    def write(route, body, status=201, version=None, key=None):
        return api(manager, route, body, status, period=session, version=version, key=key or uuid4())

    def transfer(account):
        return write(path+"/assignments", dict(reason, role="reviewer", account_id=account["id"]),
                     version=api(manager, path)["version"])

    def accept(scope, period, status, key=None, browser=reviewer):
        url = "submissions/"+scope["version"]+"/decision"
        response = api(browser, url, dict(accepted=True, snapshot_id=scope["snapshot"]),
                       status, period=period, version=1, key=key or uuid4())
        if status >= 400:
            audit("review", person["id"], "failed" if status == 503 else "denied", ref=response["correlation_id"])
        return response

    changed = overlap("reviewer transfer vs acceptance", lambda: transfer(substitute),
                      lambda: accept(case, case["review"], 404))
    transfer_event = audit("assign", owner, "allowed", target=changed["id"])
    check(DecisionContext.objects.filter(pk=transfer_event.context_id, actor_id=owner, actor_role="manager",
          assignment_id=None, authorization_id=permit["id"], action="assign").exists(), "wrong manager context")
    period = transfer(person)["id"]
    check(period != case["review"], "reopened previous period")
    accept(case, case["review"], 403)
    key = uuid4()
    audit_failure(lambda: accept(case, period, 503, key))
    check(not ReviewDecision.objects.exists() and not Report.objects.exists() and
          not RequestRecord.objects.filter(request_key=key).exists(), "audit failure committed a review")
    approved = accept(case, period, 201, key)
    check(approved == accept(case, period, 201, key), "lost response changed review identity")
    event = audit("review", person["id"], "allowed", target=approved["id"])
    authority = DecisionContext.objects.get(actor_id=person["id"], assignment_id=period, action="review",
                                            authorization_id=permit["id"], engagement_id=case["case"])
    check(event.context_id == authority.pk, "review audit lost the exact assignment and client authorization")
    url, edition = publish(reviewer, period, case, approved["report_id"])

    def download(status):
        response = reviewer.get(url, secure=True, headers={"X-Period-ID": period})
        check(response.status_code == status, f"file expected {status} got {response.status_code}")
        outcome = {200:"allowed", 404:"denied", 503:"failed"}[status]
        event = audit("reportFile", person["id"], outcome, ref=response["X-Correlation-ID"])
        if status == 200:
            check(sha256(response.content).hexdigest() == edition["sha256"], "wrong report")
            check(str(event.object_ref) == edition["id"] and DecisionContext.objects.filter(
                pk=event.context_id, actor_id=person["id"], actor_role="reviewer", assignment_id=period,
                authorization_id=permit["id"], action="reportFile").exists(), "download provenance")
        else:
            check("Content-Disposition" not in response and response["Content-Type"].startswith("application/"),
                  "released a report after refusal")
            check("correlation_id" in response.json(), "non-JSON denial")

    download(200)
    released = manager.get(url, secure=True, headers={"X-Period-ID": session})
    check(released.status_code == 200 and sha256(released.content).hexdigest() == edition["sha256"],
          "manager report mismatch")
    manager_event = audit("reportFile", owner, "allowed", ref=released["X-Correlation-ID"])
    check(DecisionContext.objects.filter(pk=manager_event.context_id, actor_id=owner, actor_role="manager",
          assignment_id=None, authorization_id=permit["id"], action="reportFile").exists(),
          "manager export inherited staff authority")
    audit_failure(lambda: download(503))
    check(DecisionContext.objects.filter(action="reportFile").count() == 2, "failed download wrote context")
    overlap("reviewer transfer vs prepared download", lambda: transfer(substitute), lambda: download(404))
    period = transfer(person)["id"]
    download(200)

    def stamp(days):
        return (now()+timedelta(days=days)).isoformat().replace("+00:00", "Z")

    follow = write(customer+"/authorizations", dict(contract_ref="Follow", grantor="Office", purpose="followup",
                   scope=["Office"], starts_at=stamp(-1), ends_at=stamp(4)))
    required = api(manager, path+"/readiness")["required"][0]
    founding = dict(founding_occurrence_id=required["occurrence_id"], scope_key=required["scope_key"],
                    manual_reason="Office", due=stamp(2))
    cycle = write("findings/"+required["finding_id"]+"/followups", founding, version=required["version"])
    route = "followups/"+cycle["id"]
    team = route+"/assignments"

    def assign(account, version, status=201, key=None):
        body = dict(reason, account_id=account["id"], role="owner", permissions=["submit"])
        return write(team, body, status, version, key)

    assign(first, cycle["version"])
    version = api(manager, route)["version"]
    key = uuid4()
    audit_failure(lambda: assign(second, version, 503, key))
    check(api(manager, team)["total"] == 1 and api(manager, route)["version"] == version and
          not RequestRecord.objects.filter(request_key=key).exists(), "owner changed without audit")

    def competing_assignment(expected_version, account=first, status=409):
        body = dict(reason, account_id=account["id"], role="owner", permissions=["submit"])
        result = api(other, team, body, status, period=other_session, version=expected_version, key=uuid4())
        if status == 409:
            audit("assignCycle", peer["id"], "denied", ref=result["correlation_id"])
        else:
            audit("assignCycle", peer["id"], "allowed", target=result["id"])

    new = overlap("competing owner transfers", lambda: assign(second, version, key=key),
                  lambda: competing_assignment(version))
    assigned = audit("assignCycle", owner, "allowed", target=new["id"])
    check(DecisionContext.objects.filter(pk=assigned.context_id, actor_id=owner, actor_role="manager",
          engagement_id=case["case"], authorization_id=follow["id"], action="assignCycle").exists(),
          "transfer missing follow-up authority")
    check(api(manager, team)["total"] == 2, "extra assignment")
    previous = client_for(first)
    replacement = client_for(second)
    check(api(previous, "followups")["total"] == 0, "previous owner still has access")
    check(api(replacement, "followups")["total"] == 1, "new owner missing")
    before = api(manager, route)["version"]

    def change_analyst():
        return write(path+"/assignments", dict(reason, role="analyst", account_id=second["id"]),
                     version=api(manager, path)["version"])

    overlap("independent analyst and follow-up transfers", change_analyst,
            lambda: competing_assignment(before, first, 201))
    api(previous, path, expected=404)
    check(api(previous, "followups")["total"] == 1, "assessment transfer removed follow-up")
    check(api(replacement, path)["id"] == case["case"] and api(replacement, "followups")["total"] == 0,
          "assessment period grants follow-up")
    current = api(manager, route)["version"]

    def revoke(grant):
        return write("authorizations/"+grant["id"]+"/revoke", reason, 200, grant["version"])

    overlap("follow-up withdrawal vs transfer", lambda: revoke(follow), lambda: competing_assignment(current, second))
    audit("revoke", owner, "allowed", target=follow["id"])
    check(api(manager, team)["total"] == 3, "transfer survived grant revocation")
    check(api(previous, "followups")["total"] == 0, "withdrawn grant still allowed follow-up")
    # Two independent clients carrying the same reviewer session, as in two browser tabs.
    tab = client()
    tab.cookies = deepcopy(reviewer.cookies)
    overlap("assessment withdrawal vs acceptance and download", lambda: revoke(permit),
            lambda: accept(pending, pending["review"], 404, browser=tab), lambda: download(404))
    audit("revoke", owner, "allowed", target=permit["id"])
    denied = manager.get(url, secure=True, headers={"X-Period-ID": session})
    check(denied.status_code == 403 and "Content-Disposition" not in denied, "manager bypassed revocation")
    audit("reportFile", owner, "denied", ref=denied["X-Correlation-ID"])
    check(ReviewDecision.objects.count() == Report.objects.count() == 1, "revoked review committed")
    print("S28: actors, periods, grants, audit failures and denial of prepared files verified", flush=True)


def client_for(user):
    browser = client()
    api(browser, "auth/login", dict(login=user["login"], password=user["password"]))
    return browser


if __name__ == "__main__":
    main()
