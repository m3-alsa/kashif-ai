"""Run only under the disposable test harness with the real restricted HTTP role."""
from time import monotonic,sleep
from uuid import uuid4
from dictionary_probe import identity,api,check,connection


def complete(client,path):
    deadline=monotonic()+60
    while monotonic()<deadline:
        row=api(client,path)
        if row["state"] not in ("running","reconciling"):
            return row
        sleep(.35)
    raise AssertionError("Archive request did not settle")


def exercise():
    check(connection.settings_dict["NAME"]=="kashif_test","Unexpected deployment")
    manager,period=identity("manager")
    analyst,_=identity("analyst")
    api(analyst,"backups",expected=403)
    def send(path,body,status=202,version=None,method="post"):
        return api(manager,path,body,status,period=period,version=version,key=uuid4(),method=method)
    locations=api(manager,"storage/locations")["items"]
    dest=locations[0]["id"]
    check(locations[0]["available"],"Missing archive service")
    rule=dict(destination_ref=dest,cadence="daily",local_time="01:30",zone="UTC",enabled=False,keep_count=2)
    saved=send("backup-schedules",rule,201)
    send("backup-schedules/"+saved["id"],dict(rule,keep_count=3),200,saved["version"],"put")
    request=send("backups",dict(destination_ref=dest,reason="Synthetic acceptance"))
    result=complete(manager,"backups/"+request["backup_id"])
    check(result["state"]=="verified","Backup failed")
    bundle=api(manager,"bundles")["items"][0]
    check(result["bundle_id"]==bundle["id"],"Wrong bundle")
    data=api(manager,"storage/cleanup-preview")
    check(not data["eligible_bytes"] and data["protected_bytes"]>0,"Latest bundle exposed")
    send("storage/cleanup",dict(reason="Invalid cleanup",confirmed=True,digest=data["digest"]),409)
    print("D12.1: scoped schedule, database archive, independent verification, protected latest copy OK",flush=True)


if __name__=="__main__":
    exercise()
