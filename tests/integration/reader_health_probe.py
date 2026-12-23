"""S32. Seed historical measurements with the disposable database owner, read as runtime."""
from datetime import timedelta
import sys
from uuid import uuid4

from dictionary_probe import api, check, connection, identity
from django.db import IntegrityError, transaction
from django.utils import timezone

from evidence.models import ReaderProfile
from operations.models import Component, HealthMeasurement


def main():
    mode = sys.argv[1]
    role = {"seed":"migrator","verify":"runtime"}[mode]
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(),current_user")
        check(cursor.fetchone()==("kashif_test","kashif_test_"+role), "unsafe health probe target")
    if mode=="seed":
        for source, age in (("nmap",60), ("nuclei",0)):
            reader = ReaderProfile.objects.get(code=source)
            fields = dict(kind="reader", settings={"reader_profile_id":str(reader.pk)},
                          release="fixture-1", contract_version=1)
            component = Component.objects.get(kind="reader", settings__reader_profile_id=str(reader.pk))
            component.settings["private"] = "fixture-internal"
            component.version += 1
            component.save(update_fields=["settings", "version"])
            try:
                with transaction.atomic():
                    Component.objects.create(code="duplicate."+source, **fields)
            except IntegrityError as exc:
                check(exc.__cause__.sqlstate=="23505", "unexpected component error")
            else:
                raise AssertionError("ambiguous health link accepted")
            for offset, state in ((120,"unavailable"),(age,"ready")):
                HealthMeasurement.objects.create(component=component, readiness=state, metrics={},
                    measured_at=timezone.now()-timedelta(minutes=offset))
        return

    manager, period = identity("manager")
    readers = {r["code"]:r for r in api(manager,"readers")["items"]}
    xml, jsonl = readers["nmap"], readers["nuclei"]
    check(xml["health"]["stale"] and not jsonl["health"]["stale"], "measurement age ignored")
    check(xml["health"]["readiness"]=="ready" and xml["health"]["measured_at"], "last sample lost")
    api(manager, "readers/"+xml["id"], {"active":False, "reason":"Pause XML"},
        method="put", period=period, key=uuid4(), version=xml["version"])
    after = {r["code"]:r for r in api(manager,"readers")["items"]}
    check(after["nmap"]["health"]==dict(xml["health"],active=False), "administration changed health")
    check(after["nuclei"]==jsonl and jsonl["active"], "cross-reader effect")
    rows = {r.get("reader_id"):r for r in api(manager, "components")["items"]}
    first, second = rows[xml["id"]], rows[jsonl["id"]]
    check(not first["active"] and first["stale"] and not second["stale"], "catalog sync")
    route = "components/" + second["id"]
    for role in ("analyst", "reviewer"):
        other, _ = identity(role)
        for url in ("components", "diagnostics", route+"/settings", route+"/impact", route+"/measurements"):
            api(other, url, expected=403)
    settings = api(manager, route+"/settings")
    check(settings["values"] == settings["defaults"] and "fixture-internal" not in str(settings), "secret")
    check(api(manager, route+"/measurements")["items"][0]["cpu_pct"] is None, "invented CPU")
    check("unconfirmed" in api(manager, "diagnostics"), "missing counts")
    def put(values, status=200, key=None, version=second["version"], active=False):
        return api(manager, route, dict(active=active, reason="maintenance", values=values),
                   expected=status, period=period, method="put", version=version, key=key or uuid4())
    put([dict(key="reader_profile_id", value="test")], 422)
    patch = [dict(key="sample_interval_seconds", value="15")]
    token = uuid4()
    updated = put(patch, key=token)
    check(put(patch, key=token)==updated, "replayed changes")
    put([], 409)
    put([], 409, key=token)
    check(not updated["active"] and updated["readiness"]=="ready", "availability conflated")
    check(not next(r for r in api(manager,"readers")["items"] if r["id"]==jsonl["id"])["active"], "reader sync")
    check(Component.objects.get(pk=second["id"]).settings["private"]=="fixture-internal", "private lost")
    put(settings["defaults"], version=updated["version"], active=True)
    check(first in api(manager,"components")["items"], "unrelated component changed")
    print("D06.2: settings, roles, stale samples, diagnostics, replay and isolation OK", flush=True)
    print("S32: unique component link, stale ready sample, disabled XML and independent JSONL OK",flush=True)


if __name__=="__main__":
    main()
