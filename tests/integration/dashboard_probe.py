"""C02/C04. Run inside the disposable engagement probe after both evidence tasks."""
from uuid import uuid4

from access_probe import api, check, client
from django.db import connection, transaction
from django.test.utils import CaptureQueriesContext
from evidence.models import Receipt


def exercise(manager, analyst, reviewer, other, path, period):
    api(client(), "dashboard", expected=403)
    api(analyst, "dashboard?status=private", expected=400)
    api(analyst, "dashboard?status=draft&status=other", expected=400)
    check(api(other, "dashboard")["total"] == 0, "foreign tasks counted")
    receipt = Receipt.objects.get(batch__reference_code="Readings", original_name="report.xml")

    def row(ref):
        return dict(row_id=str(uuid4()), source="nmap", inputs=[dict(role="primary", receipt_id=ref)])

    body = dict(name="Dashboard draft", policy="wait", rows=[row(str(receipt.pk))], dependencies=[])
    draft = api(analyst, path+"/tasks", body, 201, period=period, key=uuid4())
    mixed = dict(body, rows=[*body["rows"], row("00000000-0000-4000-8000-000000000001")])
    for route, method, version in ((path+"/tasks","post",None), ("tasks/"+draft["id"],"put",1)):
        problem = api(analyst, route, mixed, 422, period=period, method=method, version=version, key=uuid4())
        issue = problem["issues"][0]
        check(issue["path"] == "/rows/1/inputs" and issue["code"] == "mixed_inputs", "mixed row not identified")
    check(api(analyst, "tasks/"+draft["id"])["version"] == 1, "mixed replacement committed")

    with CaptureQueriesContext(connection) as one:
        page = api(analyst, "dashboard?limit=1")
    with CaptureQueriesContext(connection) as many:
        full = api(analyst, "dashboard")
    check(len(many) == len(one), "dashboard query count grew with page size")
    counts = dict(total=3, draft=1, completed=1, other=1, in_progress=0)
    check(page["counts"] == counts == full["counts"] and page["total"] == 3, "training leaked into totals")
    check([row["state"] for row in full["items"]] == ["draft","completed","partial"], "wrong chronology")
    recent = page["items"][0]
    check(recent["id"] == draft["id"] and recent["period_id"] == period and
          recent["engagement_id"] == path.split("/")[1] and recent["client_name"] == "Cedar"
          and recent["engagement_name"] == "Review", "wrong dashboard context")
    check(set(recent) == {"id","name","number","state","period_id","engagement_id","client_name",
                          "engagement_name","created_at"}, "unnecessary task detail")
    for status in ("draft", "completed", "other", "in_progress"):
        subset = api(analyst, "dashboard?status="+status)
        check(subset["counts"] == counts and subset["total"] == counts[status] == len(subset["items"]),
              "filter and counts disagree")
    cursor = "dashboard?limit=1&cursor="+page["next_cursor"]
    next_page = api(analyst, cursor)
    check(next_page["items"] == full["items"][1:2] and next_page["total"] == 3, "wrong cursor")
    api(analyst, cursor+"&status=draft", expected=400)
    api(reviewer, cursor, expected=400)
    for actor in (manager, reviewer):
        case = api(actor, path)
        tasks = api(actor, "dashboard")
        check(tasks["counts"] == counts and all(row["period_id"] == case["period_id"] for row in tasks["items"]),
              "role projection or period mismatch")

    def transferred(previous, current):
        api(analyst, cursor, expected=400)
        check(api(previous, "dashboard")["counts"]["total"] == 0, "stale dashboard")
        active = api(current, path)["period_id"]
        fresh = api(current, "dashboard")
        check(active != period and fresh["counts"] == counts and
              all(row["period_id"] == active for row in fresh["items"]), "wrong reassignment period")

    return transferred


@transaction.atomic
def cross_engagement(write, manager, client_route, body, scope, analyst, other, reviewer):
    """Both engagements share one reviewer, with different analyst assignments."""
    case = write(client_route+"/engagements", dict(body, reference="E-dashboard", name="Second"))
    path = "engagements/"+case["id"]
    selected = write(path+"/scopes", scope, version=case["version"])
    activation = dict(scope_id=selected["id"], dictionary_version_id=body["dictionary_version_id"])
    for person in (other, reviewer):
        user = api(person, "auth/session")["user"]
        data = dict(account_id=user["id"], role=user["role"], reason="Second engagement")
        assignment = write(path+"/assignments", data, version=api(manager, path)["version"])
        activation[user["role"]+"_assignment_id"] = assignment["id"]
    write(path+"/activate", activation, 200, api(manager, path)["version"])
    api(other, path+"/tasks", dict(name="Unlinked draft", policy="wait", rows=[], dependencies=[]),
        201, period=activation["analyst_assignment_id"], key=uuid4())
    drafts = api(reviewer, "dashboard?status=draft&limit=1")
    check(drafts["total"] == 2 and drafts["counts"]["total"] == 4 and
          drafts["items"][0]["engagement_id"] == case["id"] and
          drafts["items"][0]["period_id"] == activation["reviewer_assignment_id"], "wrong cross-engagement link")
    check(api(analyst, "dashboard")["total"] == 3 and api(other, "dashboard")["total"] == 1,
          "another analyst's engagement exposed")
    # Keep the subsequent revocation and history checks on the original fixture.
    transaction.set_rollback(True)
