"""Exercise D03.3 through the restricted HTTP boundary on a disposable database."""
import sys
from datetime import timedelta
from uuid import uuid4

from dictionary_probe import api, check, connection, identity
from django.utils import timezone


def main():
    with connection.cursor() as cur:
        cur.execute("SELECT current_database(),current_user")
        check(cur.fetchone() == ("kashif_test", "kashif_test_runtime"), "unsafe target")
    manager, session = identity("manager")
    import suggestion_probe
    suggestion_probe.enable(manager,session)
    analyst, analyst_session = identity("analyst")
    other, _ = identity("analyst")
    reviewer, reviewer_session = identity("reviewer")

    def write(route, data, status=201, version=None, method="post", key=None):
        return api(manager, route, data, status, period=session, key=key or uuid4(),
                   version=version, method=method)

    api(analyst, "clients", expected=403)
    a, b = [write("clients", {"name":"Cedar", "reference":ref}) for ref in ("A", "B")]
    check(api(manager, "clients?q=Cedar")["total"] == 2, "same name rejected")
    write("clients", {"name":"Other", "reference":"A"}, 422)
    client = "clients/" + a["id"]
    change = dict(name="Cedar", active=True)
    write(client, change, 200, 1, "put")
    write(client, change, 409, 1, "put")
    now = timezone.now()

    def stamp(days):
        return (now + timedelta(days=days)).isoformat().replace("+00:00", "Z")

    grant = dict(contract_ref="REF", grantor="Board", purpose="assessment", scope=["Office"],
                 starts_at=stamp(-2), ends_at=stamp(3))
    grants = client + "/authorizations"
    write(grants, dict(grant, purpose="delivery"), 422)
    write(grants, dict(grant, scope=[1]), 422)
    write(grants, dict(grant, ends_at=stamp(-3)), 422)
    key = uuid4()
    permit = write(grants, grant, key=key)
    check(write(grants, grant, key=key) == permit, "grant replay")
    foreign = write("clients/"+b["id"]+"/authorizations", grant)
    delivery = write(grants, dict(grant, purpose="delivery", recipient_ref="A"))
    check(api(manager, grants)["total"] == 2, "cross-client authorization")
    dictionary = next(d for d in api(manager, "dictionaries")["items"] if d["state"]=="published")
    body = dict(name="Review", reference="E", starts_at=stamp(-1), ends_at=stamp(1),
                dictionary_version_id=dictionary["id"])
    draft = write(client+"/engagements", body)
    second_case = write("clients/"+b["id"]+"/engagements", body)
    path = "engagements/"+draft["id"]

    def current():
        return api(manager, path)["version"]

    write(path, body, 200, 1, "put")
    api(manager, path+"/scope", expected=404)
    scope = dict(authorization_id=permit["id"], limits=["Office"], exclusions=["Finance"])
    for invalid in (dict(scope, authorization_id=foreign["id"]), dict(scope, authorization_id=delivery["id"]),
                    dict(scope, limits=["Elsewhere"])):
        write(path+"/scopes", invalid, 422, current())
    target = dict(limit="Office", address="192.0.2.0/24", ports=[80, 443])
    scoped = dict(scope, targets=[target])
    original = current()
    for person, period in ((analyst, analyst_session), (reviewer, reviewer_session)):
        api(person, path+"/scopes", scoped, 403, period=period, version=original, key=uuid4())
    for invalid in (dict(target, address="127.0.0.1"), dict(target, address="192.0.2.1/24"),
                    dict(target, limit="Other"), dict(target, ports=[True]), "invalid"):
        write(path+"/scopes", dict(scope, targets=[target, invalid]), 422, original)
    write(path+"/scopes", dict(scoped, exclusions=["192.0.2.7"]), 422, original)
    for label in ("192.0.2.5-192.0.2.9", "192.0.2.5:443", "Office (192.0.2.5)"):
        for candidate in (scope, scoped):
            write(path+"/scopes", dict(candidate, exclusions=[label]), 422, original)
    check(current() == original, "invalid target changed the draft")
    pinned_key = uuid4()
    pinned = write(path+"/scopes", scoped, version=original, key=pinned_key)
    check(pinned["revision"] == 1 and pinned["targets"] == [target], "missing frozen targets")
    check(api(manager, path+"/scope") == pinned, "targets not persisted")
    legacy = write(path+"/scopes", scope, version=current())
    check("targets" not in legacy and legacy["revision"] == 2, "legacy scope changed")
    replacement = dict(target, address="192.0.2.7", ports=[443])
    selected = write(path+"/scopes", dict(scope, targets=[replacement]), version=current())
    check(selected["targets"] == [replacement], "old targets carried forward")
    check(write(path+"/scopes", scoped, version=original, key=pinned_key) == pinned,
          "new revision changed frozen targets")
    from django.db import DatabaseError, transaction
    from access.models import ScopeVersion
    try:
        with transaction.atomic():
            ScopeVersion.objects.filter(pk=pinned["id"]).update(targets=[])
    except DatabaseError as error:
        check(error.__cause__.sqlstate == "42501", "unexpected database failure")
    else:
        raise AssertionError("runtime changed frozen targets")
    check(api(manager, path+"/scope")==selected, "missing pointer")
    roster = path+"/assignments"

    def assign(person, expected=201):
        user = api(person,"auth/session")["user"]
        return write(roster, dict(account_id=user["id"], role=user["role"], reason="Staffing"),
                     expected, current())

    first, second = assign(analyst), assign(reviewer)
    activate = dict(scope_id=selected["id"], dictionary_version_id=dictionary["id"],
                    analyst_assignment_id=first["id"], reviewer_assignment_id=second["id"])
    check(api(analyst, "engagements")["total"]==0, "draft exposed")
    api(reviewer, path, expected=404)
    write(path+"/activate", dict(activate, analyst_assignment_id=str(uuid4())), 409, current())
    write(path+"/activate", activate, 200, current())
    write(path+"/scopes", scoped, 409, current())
    check(api(manager, path+"/scope") == selected, "active scope changed")
    write(path, body, 409, current(), "put")
    check(api(analyst, "engagements?q=Cedar")["total"]==1, "unrestricted count")
    public_scope = {k:v for k,v in selected.items() if k != "targets"}
    for person in (analyst, reviewer):
        check(api(person,path+"/scope")==public_scope, "unexpected staff scope projection")
    api(other,path,expected=404)
    api(analyst,roster,expected=403)
    check(api(analyst,path)["period_id"]==first["id"], "wrong period")

    def journey(permit):
        import complete_report_probe
        import reading_probe
        def exercise(deposit,submit,wait,publish):
            complete_report_probe.exercise(write,manager,analyst,reviewer,other,path,first["id"],assign,
                                           permit,delivery,deposit,submit,wait,publish)
        reading_probe.exercise(write,analyst,reviewer,other,path,first["id"],journey=exercise)

    if len(sys.argv) == 2:
        import reading_probe
        if sys.argv[1] in ("--journey-only", "--broker-outage"):
            journey(permit)
            if sys.argv[1] == "--broker-outage":
                # The first permit was revoked. Use the other customer's independent grant.
                from broker_status_probe import queue_training
                path = "engagements/" + second_case["id"]
                roster = path + "/assignments"
                bound = write(path+"/scopes", dict(scope, authorization_id=foreign["id"]), version=current())
                staff, review = assign(analyst), assign(reviewer)
                write(path+"/activate", dict(activate, scope_id=bound["id"],
                      analyst_assignment_id=staff["id"], reviewer_assignment_id=review["id"]), 200, current())
                queue_training(write, analyst, path, staff["id"])
            return
        if sys.argv[1]=="--mapped-only":
            import reader_proposal_probe
            transferred_proposal = reader_proposal_probe.exercise(write,manager,analyst,reviewer,other,path,first["id"])
            denied_export=reading_probe.exercise(write, analyst, reviewer, other, path, first["id"], mapped_only=True)
            replacement=assign(other)
            denied_export()
            transferred_proposal()
            api(analyst,path+"/finding-views",period=first["id"],expected=404)
            check(api(other,path+"/finding-views",period=replacement["id"])["views"]==[],"transferred selection")
            return
        reading_probe.exercise(write, analyst, reviewer, other, path, first["id"], fleet=sys.argv[1])
        return
    import evidence_probe
    old_download = evidence_probe.exercise(analyst, reviewer, other, path, first["id"])
    import reading_probe
    source = reading_probe.exercise(write, analyst, reviewer, other, path, first["id"])
    from composer_probe import exercise
    task, receipt, intent, intent_key = exercise(write, manager, analyst, reviewer, other, path, first["id"])
    # Publishing the next glossary must not substitute the terms pinned on activation.
    upcoming = write("dictionaries", {"reason":"New terminology"})
    latest = write("dictionaries/"+upcoming["id"]+"/publish", {"reason":"Approved"}, 200, 1)
    terms = "dictionaries/"+dictionary["id"]+"/entries"
    check(api(analyst, terms)["total"] == 3, "pinned terms inaccessible")
    api(other, terms, expected=404)
    from workspace_probe import check_layout
    stale_save = check_layout(analyst, other, path, first["id"])
    import confirmation_probe
    confirmation_probe.exercise(write, analyst, reviewer, other, path, first["id"])
    import dashboard_probe
    transferred = dashboard_probe.exercise(manager, analyst, reviewer, other, path, first["id"])
    from alerts_probe import handoff
    stale_read = handoff(analyst,other)
    from stream_probe import check_stream
    stale_socket = check_stream(analyst,path,first["id"])
    assign(other)
    transferred(analyst, other)
    api(analyst,path+"/draft",expected=404,period=first["id"])
    api(other,path+"/draft",expected=404,period=api(other,path)["period_id"])
    api(analyst,source,expected=404)
    check(old_download().status_code == 404, "transfer retained file access")
    stale_socket()
    stale_read()
    check(api(other,"notifications")["total"]>0,"replacement not notified")
    stale_save()
    api(analyst,task,expected=404)
    api(analyst,receipt,expected=403,period=first["id"])
    check(api(other,task)["version"] == 4, "lost draft on handoff")
    api(analyst, terms, expected=404)
    check(api(other, terms)["total"] == 3, "transfer lost dictionary")
    api(analyst,path+"/scope",expected=404)
    fresh = assign(analyst)
    transferred(other, analyst)
    check(old_download().status_code == 403, "old link usable on return")
    stale_socket()
    stale_read()
    stale_save()
    check(fresh["id"]!=first["id"] and api(analyst,path)["period_id"]==fresh["id"], "old period reused")
    api(analyst,path,expected=403,period=first["id"])
    api(analyst,path+"/tasks",intent,403,period=first["id"],key=intent_key)
    check(api(manager,roster)["total"]==4, "lost assignment history")
    dashboard_probe.cross_engagement(write, manager, client, dict(body, dictionary_version_id=latest["id"]),
                                     scope, analyst, other, reviewer)
    import delivery_probe
    delivery_probe.exercise(manager,analyst,reviewer,other,path,write,delivery,grants,grant)
    import corrections_probe
    corrections_probe.exercise(manager,reviewer,analyst,path,write,delivery)
    reason = {"reason":"Contract ended"}
    revoke = "authorizations/"+permit["id"]+"/revoke"
    write(revoke, reason, 200, 1)
    write(revoke, reason, 409, 2)
    api(analyst, path, expected=404)
    check(api(reviewer,"engagements")["total"]==0, "revoked count")
    check(api(reviewer,"dashboard")["total"]==0, "revoked dashboard")
    import report_probe
    report_probe.revoked(reviewer,path)
    api(reviewer,path+"/assets",expected=404)
    api(reviewer,path+"/relations",expected=404)
    print("C02/C04: mixed input rejection, dashboard totals, cursors, handoff and revocation OK", flush=True)
    assign(other, 409)
    write(path+"/cancel", reason, 200, current())
    check(all(a["ends_at"] for a in api(manager,roster)["items"]), "open periods")
    new = write(grants, grant)
    check(new["revision"]==2, "grant version")
    api(analyst,terms,expected=404)
    body["dictionary_version_id"] = latest["id"]
    draft = write(client+"/engagements", dict(body, reference="E2"))
    path = "engagements/"+draft["id"]
    write(path+"/scopes", dict(scope,authorization_id=new["id"]), version=1)
    snapshot = current()
    write("authorizations/"+new["id"]+"/revoke",reason,200,1)
    write(path, body, 409, snapshot, "put")
    print("D03.3: isolation, scope, activation, handoff, revocation and history OK",flush=True)
    # A separate engagement keeps generic result samples out of the historical journey.
    grant3 = write(grants, dict(grant,contract_ref="R04"))
    draft = write(client+"/engagements", dict(body,reference="R04"))
    path = "engagements/"+draft["id"]
    pinned = write(path+"/scopes",dict(scope,authorization_id=grant3["id"]),version=1)
    roster = path+"/assignments"
    first, second = assign(analyst), assign(reviewer)
    write(path+"/activate",dict(scope_id=pinned["id"], dictionary_version_id=latest["id"],
        analyst_assignment_id=first["id"],reviewer_assignment_id=second["id"]),200,current())
    denied_export=reading_probe.exercise(write,analyst,reviewer,other,path,first["id"],mapped_only=True)
    import reader_proposal_probe
    transferred_proposal = reader_proposal_probe.exercise(write,manager,analyst,reviewer,other,path,first["id"])
    replacement=assign(other)
    denied_export()
    transferred_proposal()
    api(analyst,path+"/finding-views",period=first["id"],expected=404)
    check(api(other,path+"/finding-views",period=replacement["id"])["views"]==[],"transferred selection")

    # Use an independent scope so the journey can revoke it without changing older fixtures.
    final = write(grants, dict(grant,contract_ref="I01"))
    draft = write(client+"/engagements", dict(body,reference="I01"))
    path = "engagements/"+draft["id"]
    pinned = write(path+"/scopes",dict(scope,authorization_id=final["id"]),version=1)
    roster = path+"/assignments"
    first, second = assign(analyst), assign(reviewer)
    write(path+"/activate",dict(scope_id=pinned["id"],dictionary_version_id=latest["id"],
        analyst_assignment_id=first["id"],reviewer_assignment_id=second["id"]),200,current())
    journey(final)


if __name__ == "__main__":
    main()
