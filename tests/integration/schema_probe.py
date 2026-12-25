"""Inspect the disposable D01.1 cluster and compare both migration passes."""
import json
import os
from pathlib import Path
import sys
from hashlib import sha256

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/server"))
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
import django

django.setup()
from django.db import IntegrityError, connection, transaction
from django.test import Client
from access.models import Account


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def rows(query):
    with connection.cursor() as cursor:
        cursor.execute(query)
        return cursor.fetchall()


def catalog():
    """Return stable definitions without table OIDs, role names or credentials."""
    return {
        "columns": rows("SELECT column_name, data_type, character_maximum_length, is_nullable, "
                        "column_default FROM information_schema.columns "
                        "WHERE table_schema='public' AND table_name='k_account' ORDER BY 1"),
        "indexes": rows("SELECT indexdef FROM pg_indexes WHERE schemaname='public' "
                        "AND tablename='k_account' ORDER BY indexdef"),
        "constraints": rows("SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
                            "WHERE conrelid = 'public.k_account'::regclass ORDER BY conname"),
        "triggers": rows("SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal "
                         "AND tgrelid = 'public.k_account'::regclass ORDER BY 1"),
        "extension": rows("SELECT extversion FROM pg_extension WHERE extname='btree_gist'"),
    }


def exercise_account():
    """Roll back the synthetic user even when every assertion passes."""
    with transaction.atomic():
        user = Account.objects.create_user("  Sample  ", "Synthetic", "analyst", "test-only")
        user.refresh_from_db()
        require(user.login == "sample" and user.version == 1 and user.check_password("test-only")
                and user.must_change_password and user.session_epoch == 0, "account defaults")
        for change in ({"login": " Mixed "}, {"role": "invalid"}, {"display_name": "  "},
                       {"password": ""}, {"session_epoch": -1}, {"version": 3}, {"version": 1}):
            try:
                with transaction.atomic():
                    Account.objects.filter(pk=user.pk).update(**{"version": 2, **change})
            except IntegrityError as error:
                require(error.__cause__.sqlstate == "23514", "unexpected rejection")
            else:
                raise RuntimeError(f"Invalid edit allowed: {change.keys()}")
        require(Account.objects.filter(pk=user.pk, version=1).update(version=2) == 1, "version update")
        transaction.set_rollback(True)
    require(not Account.objects.exists(), "test data not rolled back")


def main():
    stage = sys.argv[1]
    expected = "runtime" if stage == "runtime" else "migrator"
    require(os.environ["KASHIF_ENV"] == "test" and
            rows("SELECT current_database(), current_user") ==
            [("kashif_test", "kashif_test_" + expected)], "unexpected verification target")
    if stage == "empty":
        require(rows("SELECT to_regclass('public.k_account'), to_regprocedure('k_guard_version()')") ==
                [(None, None)], "reverse migration left account objects")
        require(not rows("SELECT 1 FROM pg_extension WHERE extname='btree_gist'"), "extension remains")
        print("reverse: account, version function and extension absent")
        return

    state = catalog()
    # The original baseline predates 0006. Verify the additive columns separately.
    if stage == "runtime":
        extra = {"phone": 32, "email": 254, "digital_address": 180}
        contacts = [col for col in state["columns"] if col[0] in extra]
        require({name: size for name, kind, size, nullable, default in contacts
                 if kind == "character varying" and nullable == "NO" and default} == extra, "contact schema")
        state["columns"] = [col for col in state["columns"] if col[0] not in extra]
    require(len(state["columns"]) == 11 and state["extension"], "missing columns or btree_gist")
    checks = {name for name, _ in state["constraints"] if name.startswith("k_account_ck")}
    require(checks == {f"k_account_ck{n}" for n in range(1, 8)}, "check drift")
    require(len(state["triggers"]) == 1 and "k_version_step" in state["triggers"][0][0], "trigger")
    require(any("UNIQUE INDEX" in item and "(login)" in item for item, in state["indexes"]), "login")
    data = json.dumps(state, sort_keys=True).encode()
    print(stage, sha256(data).hexdigest(), "indexes", state["indexes"], flush=True)
    baseline = Path(sys.argv[2])
    if stage == "initial":
        baseline.write_bytes(data)
        return
    require(data == baseline.read_bytes(), "reapplied catalog differs from initial migration")
    require(rows("SELECT has_schema_privilege(current_user,'public','CREATE'), "
                 "has_database_privilege(current_user,current_database(),'CREATE')") ==
            [(False, False)], "runtime can change schema")
    require(rows("SELECT has_table_privilege(current_user,'django_migrations','UPDATE'), "
                 "has_table_privilege(current_user,'k_account','DELETE')") ==
            [(False, False)], "runtime must not rewrite migration history or delete accounts")
    require(rows("SELECT COUNT(*) FROM django_migrations")[0][0] > 0, "missing migration history")
    exercise_account()
    require(Client(HTTP_HOST="localhost").get("/health/ready/").json() == {"ready": True}, "readiness")
    print("runtime: 7 invalid writes rejected, version step accepted, zero accounts, readiness OK")


if __name__ == "__main__":
    main()
