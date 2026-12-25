"""S19. Run against a fresh control plane with only encrypted bundles and the custody list."""
from pathlib import Path
from time import monotonic, sleep
from uuid import UUID, uuid4
import json

from archive_probe import complete
from dictionary_probe import api, check, connection, identity
from django.conf import settings
from workflow.models import Job
from operations.models import BackupBundle


def exercise():
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(), current_user, (SELECT count(*) FROM k_account)")
        check(cursor.fetchone()==("kashif_test","kashif_test_runtime",0),"Expected blank isolated deployment")
    root = Path(settings.EVIDENCE_ROOT).parent
    custody = json.loads((root/"custody.json").read_text())
    manager,period = identity("manager")

    def send(path,body,status=202,version=None):
        return api(manager,path,body,status,period=period,key=uuid4(),version=version)

    def discover(entry,expected):
        job = send("bundles/rediscover",entry)
        deadline = monotonic()+45
        while monotonic()<deadline:
            state = Job.objects.get(pk=job["job_id"]).state
            if state in ("failed","done"):
                check(state==expected,"Unexpected rediscovery outcome "+state)
                return
            sleep(.3)
        raise AssertionError("Rediscovery did not settle")

    check(not api(manager,"bundles")["items"],"Catalogue survived")
    earlier,later=custody
    folder=root/"archives"/UUID(earlier["manifest_ref"]).hex
    report=next((folder/"report").iterdir())
    absent=report.with_suffix(".absent")
    report.rename(absent)
    try:
        discover(earlier,"failed")
        check(not api(manager,"bundles")["items"],"Incomplete bundle registered")
    finally:
        absent.rename(report)
    discover(dict(earlier,manifest_digest="0"*64),"failed")
    discover(earlier,"done")
    send("bundles/rediscover",earlier,409)
    old=api(manager,"bundles")["items"][0]
    check(old["source"]=="rediscovered" and old["size_bytes"]>0 and
          BackupBundle.objects.get(pk=old["id"]).attempt_id is None,"Fabricated provenance")
    target=api(manager,"storage/locations")["items"][1]["id"]
    path="bundles/"+old["id"]+"/restores"
    request=dict(manifest_digest=old["manifest_digest"],isolated_target_ref=target,confirmed=True)

    def blocked(body):
        task=send(path,body,version=old["version"])
        route="restores/"+task["restore_id"]
        value=complete(manager,route)
        check(value["state"]=="blocked" and value["job_id"]==task["job_id"],"Lost source allowed access")
        check(not (root/"recovery-labs"/UUID(value["id"]).hex).exists(),"Old material exposed")
        return {row["kind"]:row for row in api(manager,route+"/checks")["items"]}

    checks=blocked(request)
    check(checks["authorization"]["outcome"]=="blocked" and
          checks["publications"]["outcome"]=="blocked","Lost authority was trusted")
    discover(later,"done")
    newer=next(b for b in api(manager,"bundles")["items"] if b["id"]!=old["id"])
    send(path,dict(request,comparison_id=old["id"]),422,old["version"])
    checks=blocked(dict(request,comparison_id=newer["id"]))
    for group in ("authorization","publications"):
        diff=checks["comparison_"+group]
        check(diff["outcome"]=="blocked" and diff["source_ref"]==later["manifest_ref"] and
              diff["covered_until"]==newer["cutoff_at"],"Lost comparison provenance for "+group)
    with connection.cursor() as cursor:
        cursor.execute("SELECT (SELECT count(*) FROM k_account),(SELECT count(*) FROM k_report_version)")
        check(cursor.fetchone()==(1,0),"Restore leaked accounts or reports to the new database")
    print("S19: blank database, missing report, wrong digest, lost catalogue, no source, later revocation and Word correction OK",flush=True)


if __name__=="__main__":
    exercise()
