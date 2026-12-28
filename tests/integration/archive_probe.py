"""Run only under the disposable test harness with the real restricted HTTP role."""
from time import monotonic,sleep
from uuid import UUID,uuid4
from pathlib import Path
import os
import json
from django.conf import settings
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
    from kit_journey import exercise as run_kit
    from archive_publication import publication
    replace=publication(manager,analyst,*run_kit(manager,period,analyst))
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
    from reviews.models import ReportPdf
    check(ReportPdf.objects.filter(content__isnull=False).count()==1,"Missing active print copy")
    check(bundle["format_version"]==2 and "KASHIF_ARCHIVE_KEY" not in os.environ,"Key isolation or format")
    root=Path(settings.EVIDENCE_ROOT).parent
    folder=root/"archives"/UUID(bundle["manifest_ref"]).hex
    check((folder/"manifest.enc").is_file() and not (folder/"manifest.json").exists(),"Manifest exposed")
    with (folder/"database.dump").open("rb") as dump:
        check(dump.read(5)!=b"PGDMP","Unencrypted database")
    data=api(manager,"storage/cleanup-preview")
    check(not data["eligible_bytes"] and data["protected_bytes"]>0,"Latest bundle exposed")
    send("storage/cleanup",dict(reason="Invalid cleanup",confirmed=True,digest=data["digest"]),409)
    print("D12.1: scoped schedule, database archive, independent verification, protected latest copy OK",flush=True)

    action="bundles/"+bundle["id"]+"/restores"
    restore=dict(isolated_target_ref=dest,manifest_digest=bundle["manifest_digest"],confirmed=True)
    send(action,restore,422,bundle["version"])
    restore["isolated_target_ref"]=locations[1]["id"]
    send(action,dict(restore,manifest_digest="0"*64),409,bundle["version"])
    # Alter only a synthetic member, then replace it with the intact test bytes.
    member=next((folder/"original").iterdir())
    sealed=member.read_bytes()
    try:
        member.write_bytes(sealed[:-1])
        rejected=send(action,restore,202,bundle["version"])
        check(complete(manager,"restores/"+rejected["restore_id"])["state"]=="failed","Truncated asset accepted")
    finally:
        member.write_bytes(sealed)
    task=send(action,restore,202,bundle["version"])
    lookup="restores/"+task["restore_id"]
    result=complete(manager,lookup)
    checks=api(manager,lookup+"/checks")["items"]
    check(result["state"]=="verified" and len(checks)>=3 and all(c["outcome"]=="verified" for c in checks),
          "Recovery checks failed "+str(checks))
    api(analyst,lookup,expected=403)
    lab=root/"recovery-labs"/UUID(task["restore_id"]).hex
    plain=(lab/"original"/member.name).read_bytes()
    check(plain and plain not in sealed,"Plaintext asset in archive")
    # Revoke an account after the snapshot. A valid old archive cannot reopen it.
    replace()
    check(ReportPdf.objects.filter(content__isnull=True).count()==1,"Superseded PDF bytes retained")
    actor=api(analyst,"auth/session")["user"]
    send("accounts/"+actor["id"],dict(display_name=actor["display_name"],is_active=False,reason="Test revoked account"),
         200,actor["version"],"put")
    api(analyst,"auth/session",expected=403)
    newer=send(action,restore,202,bundle["version"])
    read="restores/"+newer["restore_id"]
    check(complete(manager,read)["state"]=="blocked","Revocation missed")
    check(any(c["kind"]=="authorization" and c["outcome"]=="blocked" for c in api(manager,read+"/checks")["items"]),
          "Missing authorization discrepancy")
    check(not (root/"recovery-labs"/UUID(newer["restore_id"]).hex).exists(),"Blocked files exposed")
    check(any(c["kind"]=="publications" and c["outcome"]=="blocked" for c in api(manager,read+"/checks")["items"]),
          "Correction missed")
    fresh=send("backups",dict(destination_ref=dest,reason="Post-correction checkpoint"))
    latest=complete(manager,"backups/"+fresh["backup_id"])
    check(latest["state"]=="verified","Newer archive failed")
    item=next(b for b in api(manager,"bundles")["items"] if b["id"]==latest["bundle_id"])
    (root/"custody.json").write_text(json.dumps([
        {k:b[k] for k in ("manifest_ref","manifest_digest")} for b in (bundle,item)
    ]),encoding="ascii")
    print("S19 subset: encrypted files, truncation rejected, post-backup account revocation blocked OK",flush=True)
    print("D12.2: invalid target, stale digest, isolated PostgreSQL recovery and checks OK",flush=True)


if __name__=="__main__":
    exercise()
