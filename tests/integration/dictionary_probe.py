"""D03.2 acceptance against PostgreSQL, including two independent manager sessions."""
from concurrent.futures import ThreadPoolExecutor
import secrets
from threading import Barrier
from uuid import uuid4

from access_probe import Account, AuditEvent, api, check, client, connection
from django.db import connections, IntegrityError, transaction


def identity(role):
    password, replacement = secrets.token_urlsafe(), secrets.token_urlsafe()
    login = role + uuid4().hex
    Account.objects.create_user(login, role, role, password)
    c = client()
    first = api(c, "auth/login", dict(login=login, password=password))
    api(c, "auth/password", dict(current=password, replacement=replacement),
        period=first["period_id"], version=first["user"]["version"])
    return c, api(c, "auth/login", dict(login=login, password=replacement))["period_id"]


def term(label, alias=None, category="Network"):
    data = dict(label=label, normalized_key=label.lower(), category=category, definition="تعريف تجريبي")
    if alias:
        data["alias_of_id"] = alias
    return data


def entries(revision):
    return "dictionaries/" + revision["id"] + "/entries"


def main():
    with connection.cursor() as cur:
        cur.execute("SELECT current_database(),current_user")
        check(cur.fetchone() == ("kashif_test", "kashif_test_runtime"), "unsafe target")
    manager, period = identity("manager")
    check(api(manager, "dictionaries")["total"] == 0, "unexpected versions")
    analyst, analyst_period = identity("analyst")
    reviewer, _ = identity("reviewer")
    reason = {"reason":"Terminology review"}

    def write(path, body, status, version=None, key=None):
        return api(manager, path, body, status, period=period, version=version, key=key or uuid4(),
                   method="put" if path.startswith("entries/") else "post")

    api(analyst, "dictionaries", reason, 403, period=analyst_period, key=uuid4())
    key = uuid4()
    first = write("dictionaries", reason, 201, key=key)
    check(first == write("dictionaries",reason,201,key=key), "create replay")
    check(first["revision"] == 1 and first["state"] == "draft", "initial draft")
    write("dictionaries", reason, 409)
    path = entries(first)
    publish = "dictionaries/" + first["id"] + "/publish"
    write(publish,reason,409,1)
    for reader in (analyst, reviewer):
        check(api(reader, "dictionaries")["items"] == [], "draft listed")
        api(reader, path, expected=404)
    root = write(path,term("Service"),201,1)
    write(path,term("Other"),409,1)
    write(path,{**term("Service"),"normalized_key":" SERVICE "},422,2)
    write(path,term("Incorrect",root["id"],"Other"),422,2)
    alias = write(path,term("Endpoint",root["id"]),201,2)
    tip = write(path,term("Listener",alias["id"]),201,3)
    edit = "entries/" + root["id"]
    write(edit,term("Service",root["id"]),422,1)
    write(edit,term("Service",tip["id"]),422,1)
    write(edit,term("Service",category="Other"),422,1)
    page = api(manager,path+"?limit=1")
    check(page["total"] == 3 and page["next_cursor"], "pagination")
    check(api(manager,path+"?q=listen")["items"] == [tip], "search")
    write(publish,reason,409,3)
    from knowledge.models import DictionaryEntry, DictionaryVersion
    # Simulate a cycle introduced outside the service. Publication must recheck it.
    with transaction.atomic():
        DictionaryEntry.objects.filter(pk=root["id"]).update(alias_of_id=tip["id"],version=2)
        write(publish,reason,422,4)
        check(DictionaryVersion.objects.get(pk=first["id"]).state == "draft", "cycle published")
        transaction.set_rollback(True)
    live = write(publish,reason,200,4)
    check(live["state"]=="published", "publication")
    original = api(manager,path)["items"]
    for reader in (analyst, reviewer):
        check(api(reader,path)["items"] == original, "published access")
    write(edit,term("Changed"),409,1)
    try:
        with transaction.atomic():
            DictionaryEntry.objects.filter(pk=root["id"]).update(label="Forbidden",version=2)
    except IntegrityError as exc:
        check(exc.__cause__.sqlstate == "23514", "unexpected trigger failure")
    else:
        raise AssertionError("direct edit of published terms succeeded")
    second = write("dictionaries",reason,201)
    path2 = entries(second)
    cloned = {e["label"]:e for e in api(manager,path2)["items"]}
    copy = cloned["Service"]
    check(copy["id"] != root["id"] and cloned["Endpoint"]["alias_of_id"] == copy["id"], "clone graph")
    write(path2,term("External",root["id"]),422,1)
    check(api(analyst,"dictionaries")["items"]==[live], "new draft leaked")
    # Both managers start with the same snapshot. Whichever takes the parent lock
    # first, the other must observe a changed version or a sealed dictionary.
    peer, peer_period = identity("manager")
    publish2 = "dictionaries/" + second["id"] + "/publish"
    barrier = Barrier(2,timeout=15)

    def race(publishing):
        c, token = (peer,peer_period) if publishing else (manager,period)
        url = publish2 if publishing else "entries/"+copy["id"]
        headers = {"X-CSRFToken":api(c,"auth/csrf")["csrf_token"],"X-Period-ID":token,
                   "X-Expected-Version":"1","Idempotency-Key":str(uuid4())}
        try:
            barrier.wait()
            call = c.post if publishing else c.put
            return call("/api/v1/"+url,reason if publishing else term("Updated"),
                        secure=True,headers=headers,content_type="application/json").status_code
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(race,[True,False]))
    check(sorted(codes)==[200,409], f"edit vs publish {codes}")
    if codes[0]==409:
        write(publish2,reason,200,2)
    check(api(manager,path)["items"]==original, "historical terms changed")
    check(api(manager,path2)["total"]==3, "lost entries")
    check(DictionaryVersion.objects.filter(state="published").count()==1, "two published versions")
    check(DictionaryVersion.objects.get(pk=first["id"]).state=="retired", "prior version not retired")
    check(AuditEvent.objects.filter(action="publishDictionary",result="allowed").count()==2,"audit")
    print("D03.2 dictionary: visibility, alias graph, immutability, clone and race OK",codes,flush=True)


if __name__ == "__main__":
    main()
