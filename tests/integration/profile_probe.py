"""D04.1 lifecycle, role visibility and version pinning on an isolated PostgreSQL database."""
import json
from pathlib import Path
from uuid import uuid4

from dictionary_probe import api, check, connection, identity
from django.db import IntegrityError, transaction


def main():
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(),current_user")
        check(cursor.fetchone() == ("kashif_test", "kashif_test_runtime"), "unsafe target")
    manager, period = identity("manager")
    analyst, token = identity("analyst")
    reviewer, _ = identity("reviewer")

    def write(route, body, status=201, version=None, method="post", key=None):
        return api(manager, route, body, status, period=period, version=version,
                   key=key or uuid4(), method=method)

    check(api(manager, "readers")["total"] == 0, "unexpected readers")
    write("readers", dict(code="bad", name="bad", source="external"), 422)
    bundles = json.loads((Path(__file__).resolve().parents[2]/"packages/reader-contracts.json").read_text())
    for source in ("nmap","nuclei"):
        spec = bundles[source]
        new = dict(code=source, name=source.title(), source=source)
        api(analyst, "readers", new, 403, period=token, key=uuid4())
        key = uuid4()
        reader = write("readers", new, key=key)
        check(write("readers", new, key=key)==reader, "reader replay")
        write("readers", new, 422)
        check(reader["health"]["readiness"]=="unknown", "inferred readiness")
        path = "readers/"+reader["id"]
        versions = path+"/versions"

        def current():
            return next(x["version"] for x in api(manager,"readers")["items"] if x["id"]==reader["id"])

        write(versions, dict(spec, package_digest="0"*64), 422, current())
        write(versions, dict(spec, contract_version=True), 422, current())
        write(versions, dict(spec, allowed_changes=["unregistered"]), 422, current())
        write(versions, dict(spec, defaults=spec["defaults"]*2), 422, current())
        write(versions, dict(spec, input_spec=dict(spec["input_spec"],max_bytes=10**12)),422,current())
        draft = write(versions,spec,version=current())
        route = "profiles/"+draft["id"]
        for person in (analyst,reviewer):
            api(person,route,expected=404)
            check(not api(person,versions)["items"],"draft listed")
        api(analyst,route,spec,403,period=token,key=uuid4(),version=1,method="put")
        write(versions,spec,409,1)
        edit = dict(spec, allowed_changes=[])
        updated = write(route,edit,200,1,"put")
        write(route,edit,409,1,"put")

        def transition(row,state,expected=200):
            return write("profiles/"+row["id"]+"/transition",dict(state=state,reason="Review"),
                         expected,row["version"])

        transition(draft,"published",409)
        first = transition(updated,"published")
        check(api(analyst,versions)["items"][0]["id"]==first["id"],"not selectable")
        write(route,spec,409,first["version"],"put")
        try:
            with transaction.atomic(), connection.cursor() as cur:
                cur.execute("UPDATE k_profile_version SET defaults='{}', version=version+1 WHERE id=%s",
                            [first["id"]])
        except IntegrityError as exc:
            check(exc.__cause__.sqlstate=="23514","wrong PostgreSQL guard")
        else:
            raise AssertionError("published contents changed")
        # Temporary row represents D04.2's FK without creating the workflow tables early.
        with connection.cursor() as cur:
            cur.execute("CREATE TEMP TABLE IF NOT EXISTS pinned_input (version_id uuid)")
            cur.execute("INSERT INTO pinned_input VALUES (%s)", [first["id"]])
        second = transition(write(versions,spec,version=current()),"published")
        previous = api(reviewer,route)
        check(previous["state"]=="retired" and previous["allowed_changes"]==[], "old row changed")
        check(api(analyst,versions)["total"]==1, "retired selectable")
        with connection.cursor() as cur:
            cur.execute("SELECT revision FROM pinned_input JOIN k_profile_version ON version_id=id WHERE id=%s",
                        [first["id"]])
            check(cur.fetchone()==(1,), "implicit migration")
        transition(previous,"published",409)
        write(path,dict(active=False,reason="Pause"),200,current(),"put")
        check(api(analyst,versions)["total"]==0,"disabled reader selectable")
        write(path,dict(active=True,reason="Restore"),200,current(),"put")
        retired=transition(second,"retired")
        revoked=transition(retired,"revoked")
        transition(revoked,"published",409)
        check(not api(analyst,versions)["items"],"revoked selectable")
    reader = write("readers", dict(code="csv.mapped", name="Inventory CSV", source="csv"))
    path = "readers/"+reader["id"]+"/versions"
    spec = bundles["csv"]
    def mapped(address, status):
        return dict(spec, defaults=spec["defaults"] + [
            dict(key="address_column", value=address), dict(key="status_column", value=status)])
    for bad in (mapped("IP","ip"), mapped("", "Status"), mapped("IP\n", "State"),
                dict(mapped("IP","State"), allowed_changes=["status_column"]),
                dict(spec, defaults=mapped("IP","State")["defaults"][:-1])):
        write(path, bad, 422, reader["version"])
    data = mapped("Device IP", "حالة الجهاز")
    draft = write(path, data, version=reader["version"])
    route = "profiles/"+draft["id"]
    published = write(route+"/transition", dict(reason="Approved", state="published"), 200, draft["version"])
    saved = api(analyst, route)
    options = {pair["key"]:pair["value"] for pair in saved["defaults"]}
    check(options["address_column"]=="Device IP" and options["status_column"]=="حالة الجهاز","lost mapping")
    write(route, spec, 409, published["version"], "put")
    from evidence.isolation import run
    sample = "Owner;حالة الجهاز;Device IP\nprivate;UP;192.0.2.4\n".encode()
    result = run("csv", sample, options)
    check(result["state"]=="complete" and result["rows"][0]["paths"]["address"]=="record 2 / Device IP"
          and "private" not in str(result), "published column mapping failed in isolation")
    print("D04.1: XML, JSONL, mapped CSV, visibility, publication, pinning and revocation OK",flush=True)


if __name__ == "__main__":
    main()
