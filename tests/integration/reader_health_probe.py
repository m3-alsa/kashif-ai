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
            component = Component.objects.create(code="fixture."+source, **fields)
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
    print("S32: unique component link, stale ready sample, disabled XML and independent JSONL OK",flush=True)


if __name__=="__main__":
    main()
