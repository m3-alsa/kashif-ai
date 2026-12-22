"""DB03 regression lab. Creates its own disposable container and never accepts a database URL."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

import psycopg
import build_dictionary

ROOT = Path(__file__).resolve().parent
IMAGE = "postgres:17-alpine"


def require(ok, msg):
    if not ok:
        raise AssertionError(msg)


def docker(*args, **options):
    """Use an argument vector and never expose the ephemeral password in argv or logs."""
    return subprocess.run(["docker", *args], capture_output=True, text=True, check=True,
                          timeout=60, **options).stdout.strip()


@contextmanager
def disposable():
    """No host mounts, existing data, user-provided DSN or default database port."""
    name = "db03_" + secrets.token_hex(8)
    secret = secrets.token_urlsafe(30)
    container = docker("run", "-d", "--rm", "--pull=never", "--name", name,
                       "--publish", "127.0.0.1::5432", "--tmpfs", "/var/lib/postgresql/data:rw,size=512m",
                       "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_DB=" + name,
                       IMAGE, env={**os.environ, "POSTGRES_PASSWORD": secret})
    require(re.fullmatch("[0-9a-f]{64}", container), "Invalid container id")
    try:
        mapped = docker("port", container, "5432/tcp")
        require(re.fullmatch(r"127\.0\.0\.1:\d+", mapped), "Expected loopback-only binding")
        params = dict(host="127.0.0.1", port=int(mapped.split(":")[-1]), dbname=name,
                      user="postgres", password=secret, connect_timeout=3, sslmode="disable")
        until = time.monotonic() + 50
        while True:
            try:
                db = psycopg.connect(**params, autocommit=True)
                break
            except psycopg.OperationalError:
                if time.monotonic() >= until:
                    raise
                time.sleep(.4)
        with db:
            require(db.info.dbname == name and db.info.server_version // 10000 == 17, "Unexpected database")
            print("PostgreSQL", db.execute("SHOW server_version").fetchone()[0],
                  "image", docker("inspect", "--format", "{{.Image}}", container))
            yield db, params
    finally:
        docker("stop", "-t", "6", container)
        print("Temporary database stopped", flush=True)


def scalar(db, sql, params=None):
    return db.execute(sql, params).fetchone()[0]


def load_fixtures(db):
    """Use DB01's exact statements. Only the disposable in-memory cluster keeps the fixture."""
    ddl = (ROOT / "schema.sql").read_text(encoding="utf-8")
    print("DDL sha256", hashlib.sha256(ddl.encode()).hexdigest())
    db.execute(ddl, prepare=False)
    checks = (ROOT / "checks.sql").read_text(encoding="utf-8").strip()
    require(checks.endswith("ROLLBACK;"), "DB01 fixture boundary changed")
    db.execute(checks.removesuffix("ROLLBACK;"), prepare=False)
    n = scalar(db, "SELECT count(*) FROM passed")
    require(n == checks.count("PERFORM pg_temp.reject("), "DB01 coverage")
    db.execute("COMMIT")
    db.execute("SET search_path=kashif_spec,public")
    print("DB01 expected rejections", n)


def expect_rejection(db, label, sql, state="23514"):
    """Always roll back, including when a prohibited write unexpectedly succeeds."""
    db.execute("BEGIN")
    try:
        db.execute(sql, prepare=False)
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
    except psycopg.Error as exc:
        if exc.sqlstate != state:
            raise
        return True
    finally:
        db.execute("ROLLBACK")
    print("MISSED", label)
    return False


def integrity(db):
    cases = {
        "replace a committed response": """UPDATE k_request_record SET version=version+1,state='committed',
                finished_at=now(),result_ref=pg_temp.u(22) WHERE id=pg_temp.u(17);
            UPDATE k_request_record SET version=version+1,result_ref=pg_temp.u(23) WHERE id=pg_temp.u(17)""",
        "delivery by unrelated request actor": """INSERT INTO k_delivery(client_id,engagement_id,report_version_id,sha256,authority_id,authorization_id,recipient_ref,request_id,requested_at,available_at,received_at,receipt_ref)
            VALUES(pg_temp.u(4),pg_temp.u(6),pg_temp.u(60),repeat('b',64),pg_temp.u(15),pg_temp.u(9),'recipient',pg_temp.u(17),now(),now(),now(),'wrong-actor')""",
        "switch after reader withdrawal": """UPDATE k_profile_version SET state='revoked',version=version+1,reason='trust' WHERE id=pg_temp.u(25);
            UPDATE k_reading_context SET current_reading_id=pg_temp.u(34),version=version+1 WHERE id=pg_temp.u(32);
            INSERT INTO k_application_decision(context_id,revision,selected_id,engagement_id,authority_id,reason,decided_at)
            VALUES(pg_temp.u(32),2,pg_temp.u(34),pg_temp.u(6),pg_temp.u(13),'withdrawn',now())""",
        "move notification read time backwards": """INSERT INTO k_notification(recipient_id,event_key,kind,read_at)
            VALUES(pg_temp.u(1),'time','normal',now()-interval '2 days')""",
        "change frozen request payload": "UPDATE k_request_record SET version=version+1, body_digest=repeat('e',64)",
        "reopen an ended assignment": "UPDATE k_assignment SET version=version+1, ends_at=NULL WHERE id=pg_temp.u(12)",
        "undo revocation": """UPDATE k_authorization SET revoked_at=now(),revoke_reason='test',version=version+1 WHERE id=pg_temp.u(8);
            UPDATE k_authorization SET revoked_at=NULL,revoke_reason=NULL,version=version+1 WHERE id=pg_temp.u(8)""",
        "mutate published profile": "UPDATE k_profile_version SET version=version+1,reader_release='changed'",
        "revoke a completed reading by overwriting": "UPDATE k_reading SET state='failed',version=version+1 WHERE id=pg_temp.u(33)",
        "unpaired reading decision": """INSERT INTO k_application_decision(context_id,revision,selected_id,engagement_id,authority_id,reason,decided_at)
            VALUES(pg_temp.u(32),2,pg_temp.u(34),pg_temp.u(6),pg_temp.u(13),'orphan',now())""",
        "reassign a lease": "UPDATE k_job_lease SET worker_ref=gen_random_uuid(), version=version+1 WHERE id=pg_temp.u(50)",
        "rewind job generation": "UPDATE k_job SET lease_generation=1,version=version+1 WHERE id=pg_temp.u(30)",
        "rewind event cursor": """UPDATE k_job SET last_seq=1,version=version+1 WHERE id=pg_temp.u(30);
            UPDATE k_job SET last_seq=0,version=version+1 WHERE id=pg_temp.u(30)""",
        "erase correction trace": "DELETE FROM k_report_correction WHERE state='applied'",
        "rewrite correction trace": "UPDATE k_report_correction SET version=version+1,reason='other' WHERE state='applied'",
        "pre-retired report without correction": """INSERT INTO k_report_version(report_id,engagement_id,decision_id,revision,template_release,sha256,issued_by_id,authority_id,issued_at,replaced_at)
            VALUES(pg_temp.u(58),pg_temp.u(6),pg_temp.u(57),3,'1',repeat('c',64),pg_temp.u(3),pg_temp.u(14),now(),now())""",
        "new delivery of superseded report": """INSERT INTO k_delivery(client_id,engagement_id,report_version_id,sha256,authority_id,authorization_id,recipient_ref,request_id,requested_at,available_at,received_at,receipt_ref)
            VALUES(pg_temp.u(4),pg_temp.u(6),pg_temp.u(59),repeat('a',64),pg_temp.u(15),pg_temp.u(9),'recipient',pg_temp.u(19),now(),now(),now(),'stale')""",
        "reuse revoked authorization": """UPDATE k_authorization SET revoked_at=now(),revoke_reason='test',version=version+1 WHERE id=pg_temp.u(9);
            INSERT INTO k_delivery(client_id,engagement_id,report_version_id,sha256,authority_id,authorization_id,recipient_ref,request_id,requested_at,available_at,received_at,receipt_ref)
            VALUES(pg_temp.u(4),pg_temp.u(6),pg_temp.u(60),repeat('b',64),pg_temp.u(15),pg_temp.u(9),'recipient',pg_temp.u(19),now(),now(),now(),'withdrawn')""",
        "cross-client scope": """INSERT INTO k_scope_version(client_id,engagement_id,authorization_id,revision,limits,exclusions,effective_at,created_by_id)
            VALUES(pg_temp.u(4),pg_temp.u(7),pg_temp.u(8),1,'{}','{}',now(),pg_temp.u(1))""",
        "rewrite accepted risk": "UPDATE k_risk_acceptance SET version=version+1, ends_at=ends_at+interval '1 day'",
        "erase accepted risk": "DELETE FROM k_risk_acceptance WHERE state='accepted'",
        "rewrite published dictionary": """INSERT INTO k_dictionary_version(id,revision,state,author_id,published_at)
            VALUES(pg_temp.u(98),98,'published',pg_temp.u(1),now());
            INSERT INTO k_dictionary_entry(dictionary_version_id,category,normalized_key,label,definition)
            VALUES(pg_temp.u(98),'a','test','Sample','Sample')""",
    }
    results = [expect_rejection(db, key, sql, "23503" if key == "cross-client scope" else "23514")
               for key, sql in cases.items()]
    print("DB03 rejected", sum(results), "of", len(cases))
    return all(results)


def positive(db):
    """Check legal companion transitions and a stable report history without modifying other cases."""
    db.execute("BEGIN")
    try:
        db.execute("""
            UPDATE k_report_version SET body=NULL,storage_key=NULL,replaced_at=now(),version=version+1
            WHERE id=pg_temp.u(60);
            INSERT INTO k_report_version(id,report_id,engagement_id,decision_id,revision,template_release,body,storage_key,sha256,issued_by_id,authority_id,issued_at)
            VALUES(pg_temp.u(70),pg_temp.u(58),pg_temp.u(6),pg_temp.u(57),3,'1','{}',pg_temp.u(70),repeat('c',64),pg_temp.u(3),pg_temp.u(14),now());
            INSERT INTO k_report_correction(report_id,previous_id,replacement_id,requested_by_id,reason,state,completed_at)
            VALUES(pg_temp.u(58),pg_temp.u(60),pg_temp.u(70),pg_temp.u(1),'test','applied',now());
            UPDATE k_risk_acceptance SET version=version+1,state='revoked',revoked_at='2026-01-05',revoke_reason='test';
            UPDATE k_profile_version SET version=version+1,state='retired';
            INSERT INTO k_dictionary_version(id,revision,author_id) VALUES(pg_temp.u(99),99,pg_temp.u(1));
            INSERT INTO k_dictionary_entry(dictionary_version_id,category,normalized_key,label,definition)
            VALUES(pg_temp.u(99),'a','test','Sample','Sample');
            UPDATE k_dictionary_version SET state='published',published_at=now(),version=version+1
            WHERE id=pg_temp.u(99);
            SET CONSTRAINTS ALL IMMEDIATE;
        """)
        require(scalar(db, "SELECT count(*) FROM k_report_correction WHERE state='applied'") == 2,
                "missing second correction")
        require(scalar(db, "SELECT count(*) FROM k_delivery WHERE report_version_id=pg_temp.u(59)") == 1,
                "prior delivery lost")
        print("Valid correction, withdrawal, retirement and publication OK")
    finally:
        db.execute("ROLLBACK")


def orm_probe(params, spec):
    """Read every table via a transient, unmanaged ORM projection. No migrations are applied."""
    import django
    from django.apps import AppConfig
    from django.conf import settings

    class ReviewApp(AppConfig):
        name = "__main__"
        label = "review"
        path = str(ROOT)

    globals()["ReviewApp"] = ReviewApp
    require(django.VERSION[:2] == (5, 2), "Expected Django 5.2")
    settings.configure(
        INSTALLED_APPS=["__main__.ReviewApp"],
        AUTH_USER_MODEL="review.Account", USE_TZ=True, TIME_ZONE="UTC",
        SECRET_KEY=secrets.token_urlsafe(48),
        DATABASES={"default": dict(ENGINE="django.db.backends.postgresql", NAME=params["dbname"],
                                   HOST=params["host"], PORT=params["port"], USER=params["user"],
                                   PASSWORD=params["password"],
                                   OPTIONS={"options": "-c search_path=kashif_spec,public"})})
    django.setup()
    from django.contrib.auth.base_user import AbstractBaseUser
    from django.db import connection, models, transaction, IntegrityError
    from django.db.models.functions import Now

    models_by_table = {}
    for name, table in spec.items():
        bases = (AbstractBaseUser,) if name == "k_account" else (models.Model,)
        attrs = {"__module__": "__main__", "Meta": type("Meta", (), dict(
            app_label="review", managed=False, db_table=name))}
        if name == "k_account":
            attrs["USERNAME_FIELD"] = "login"
        for field, sql in table["fields"].items():
            prop, suggested = table["orm"][field]
            if name == "k_account" and prop in ("last_login", "password"):
                continue
            kw = {"null": "NOT NULL" not in sql and field != "id"}
            if field == "id":
                value = models.UUIDField(primary_key=True, default=uuid.uuid4)
            elif suggested.startswith(("ForeignKey(", "OneToOneField(")):
                target = suggested.split(".")[1][:-1]
                field_cls = models.OneToOneField if suggested.startswith("OneToOne") else models.ForeignKey
                value = field_cls("review." + target, on_delete=models.PROTECT, related_name="+", **kw)
            elif suggested.startswith("CharField("):
                value = models.CharField(max_length=int(suggested[10:-1]), unique=prop == "login", **kw)
            elif suggested.startswith("DecimalField("):
                value = models.DecimalField(max_digits=12, decimal_places=4, **kw)
            else:
                value = getattr(models, suggested)(**kw)
            attrs[prop] = value
        models_by_table[name] = type(table["model"], bases, attrs)
    total = 0
    errors = []
    try:
        for name, model in models_by_table.items():
            errors.extend(str(x) for x in model.check(databases=["default"]) if x.is_serious())
            fields = model._meta.concrete_fields
            require({f.column for f in fields} == set(spec[name]["fields"]), name + " columns")
            total += len(fields)
            list(model.objects.all()[:1])
        require(not errors, errors[:6])
        reading = models_by_table["k_reading"]
        row = reading.objects.select_related("context__receipt", "job").get(pk=uuid.UUID(int=0x33))
        require(row.context.receipt_id == row.receipt_id, "related object mismatch")
        account = models_by_table["k_account"]
        manager = account.objects.get(login="manager")
        try:
            with transaction.atomic():
                manager.last_login = django.utils.timezone.now()
                manager.save(update_fields=["last_login"])
        except IntegrityError as e:
            require(e.__cause__.sqlstate == "23514", "unexpected last_login failure")
        else:
            raise AssertionError("ordinary save bypassed version guard")
        with transaction.atomic():
            rows = account.objects.filter(pk=manager.pk, version=manager.version).update(
                version=models.F("version") + 1, last_login=Now())
            require(rows == 1, "login CAS")
            require(not account.objects.filter(pk=manager.pk, version=manager.version).update(
                version=models.F("version") + 1, last_login=Now()), "stale login accepted")
            transaction.set_rollback(True)
        print("Django", django.get_version(), "psycopg", psycopg.__version__,
              "unmanaged projections", len(spec), "fields", total, "JOIN + login CAS OK")
    finally:
        connection.close()


def parallel_cases(db, params):
    """Observe actual blocking on the other backend before committing. No timing-only success."""
    with psycopg.connect(**params, autocommit=True) as other, ThreadPoolExecutor(max_workers=1) as pool:
        other.execute("SET search_path=kashif_spec,public")
        other.execute("SET statement_timeout='12s'")

        def race(label, first, second, expected):
            def contender():
                try:
                    return other.execute(second).rowcount
                except psycopg.Error as e:
                    return e.sqlstate
            with db.transaction():
                db.execute(first)
                pending = pool.submit(contender)
                until = time.monotonic() + 6
                while not scalar(db, "SELECT pg_backend_pid()=ANY(pg_blocking_pids(%s))", (other.info.backend_pid,)):
                    require(not pending.done() and time.monotonic() < until, label + " did not wait")
                    time.sleep(.025)
            result = pending.result(timeout=14)
            require(result == expected, f"{label}: got {result}, expected {expected}")
            print("Blocked then resolved", label, result)

        cas = "UPDATE k_client SET name='Edited',version=version+1 WHERE reference='A' AND version=1"
        race("optimistic edit", cas, cas, 0)
        def uid(number):
            """Match the deterministic identifiers generated by pg_temp.u in DB01."""
            return "'" + str(uuid.UUID(hex=str(number).zfill(32))) + "'"

        db.execute(f"""INSERT INTO k_draft_version(id,engagement_id,number,submitted_by_id,authority_id,submitted_at,previous_id,summary)
            VALUES({uid(91)},{uid(6)},3,{uid(2)},{uid(13)},now(),{uid(53)},'{{}}');
            INSERT INTO k_snapshot(id,draft_id,engagement_id,contract_version,sha256,frozen)
            VALUES({uid(92)},{uid(91)},{uid(6)},1,repeat('a',64),'{{}}')""")
        decide = f"""INSERT INTO k_review_decision(draft_id,engagement_id,snapshot_id,reviewer_id,authority_id,accepted,decided_at)
            VALUES({uid(91)},{uid(6)},{uid(92)},{uid(3)},{uid(14)},true,now())"""
        race("same draft", decide, decide, "23505")
        race("withdraw delivery grant",
             f"UPDATE k_authorization SET version=version+1,revoked_at=now(),revoke_reason='test' WHERE id={uid(9)}",
             f"""INSERT INTO k_delivery(client_id,engagement_id,report_version_id,sha256,authority_id,authorization_id,
                      recipient_ref,request_id,requested_at,available_at,received_at,receipt_ref)
                  VALUES({uid(4)},{uid(6)},{uid(60)},repeat('b',64),{uid(15)},{uid(9)},'recipient',{uid(19)},
                         now(),now(),now(),'late')""", "23514")
        db.execute(f"INSERT INTO k_dictionary_version(id,revision,author_id) VALUES({uid(98)},98,{uid(1)})")
        race("publish vs edit",
             f"UPDATE k_dictionary_version SET version=version+1,state='published',published_at=now() WHERE id={uid(98)}",
             f"""INSERT INTO k_dictionary_entry(dictionary_version_id,category,normalized_key,label,definition)
                    VALUES({uid(98)},'a','test','Sample','Sample')""", "23514")
        # A fresh job keeps the lease check independent of any prior effect receipt.
        db.execute(f"""UPDATE k_job SET state='leased',worker_ref={uid(1)},lease_generation=1,
                       version=version+1,lease_until=now()+interval '1 hour' WHERE id={uid(29)};
            INSERT INTO k_job_lease(id,job_id,generation,worker_ref,starts_at,expires_at)
            VALUES({uid(93)},{uid(29)},1,{uid(1)},now(),now()+interval '1 hour')""")
        race("lease transfer",
             f"""UPDATE k_job SET worker_ref={uid(2)},lease_generation=2,
                     version=version+1,lease_until=now()+interval '1 hour' WHERE id={uid(29)};
                 UPDATE k_job_lease SET released_at=now(),version=version+1 WHERE id={uid(93)};
                 INSERT INTO k_job_lease(id,job_id,generation,worker_ref,starts_at,expires_at)
                 VALUES({uid(94)},{uid(29)},2,{uid(2)},now(),now()+interval '1 hour')""",
             f"""INSERT INTO k_effect(job_id,lease_id,owner_type,effect_key,result_ref)
                 VALUES({uid(29)},{uid(93)},'fixture',{uid(29)},{uid(1)})""", "23514")
        db.execute(f"""INSERT INTO k_effect(job_id,lease_id,owner_type,effect_key,result_ref)
                       VALUES({uid(29)},{uid(94)},'fixture',{uid(29)},{uid(2)})""")
        require(scalar(db, "SELECT count(*) FROM k_effect WHERE job_id=pg_temp.u(29)") == 1,
                "expected one effect after transfer")
        # Both requests observed version 1, but the deferred history can only point at one choice.
        db.execute(f"""INSERT INTO k_reading(id,context_id,receipt_id,engagement_id,batch_id,job_id,
                    independent_reason,source,profile_version_id,reader_release,started_at,ended_at,state)
                VALUES({uid(95)},{uid(32)},{uid(23)},{uid(6)},{uid(21)},{uid(26)},
                       're-read','text',{uid(25)},'1',now(),now(),'complete')""")
        race("competing readings",
             f"""UPDATE k_reading_context SET current_reading_id={uid(34)},version=version+1
                    WHERE id={uid(32)} AND version=1;
                INSERT INTO k_application_decision(context_id,revision,selected_id,engagement_id,
                    authority_id,reason,decided_at)
                VALUES({uid(32)},2,{uid(34)},{uid(6)},{uid(13)},'first',now())""",
             f"""UPDATE k_reading_context SET current_reading_id={uid(95)},version=version+1
                    WHERE id={uid(32)} AND version=1""", 0)
        require(scalar(db, "SELECT current_reading_id=pg_temp.u(34) FROM k_reading_context WHERE id=pg_temp.u(32)"),
                "competing pointer replaced the winner")
        require(scalar(db, "SELECT count(*) FROM k_delivery") == 1, "delivery history changed")
        require(scalar(db, "SELECT count(*) FROM k_review_decision") == 3, "duplicated decision")


def plans(db):
    """Representative access paths on a fixed synthetic distribution, never a throughput claim."""
    db.execute("""
        INSERT INTO k_job_event(job_id,sequence,category,occurred_at,contract_version,data)
        SELECT pg_temp.u(26),i,'progress',now()-i*interval '1 second',1,'{}'
        FROM generate_series(1,100000) i;
        UPDATE k_job SET version=version+1,last_seq=100000 WHERE id=pg_temp.u(26);
        INSERT INTO k_operation(task_id,engagement_id,position,source,profile_version_id,effective_values,state,created_at)
        SELECT pg_temp.u(43),pg_temp.u(6),i+1,'fixture',pg_temp.u(25),'{}',
               CASE WHEN i%10=0 THEN 'queued' ELSE 'completed' END,
               now()-(i/100)*interval '1 minute'
        FROM generate_series(1,20000) i;
        INSERT INTO k_job(owner_type,owner_ref,queue,priority,effect_key,state)
        SELECT 'fixture',gen_random_uuid(),'short',(i/10)%4,gen_random_uuid(),
               CASE WHEN i%10=0 THEN 'queued' ELSE 'done' END
        FROM generate_series(1,10000) i;
        INSERT INTO k_notification(recipient_id,event_key,kind,created_at,read_at)
        SELECT pg_temp.u(2),'test-'||i,'normal',now()-interval '60 days',
               CASE WHEN i%100=0 THEN now()-interval '40 days'
                    WHEN i%5=0 THEN NULL ELSE now()-interval '2 days' END
        FROM generate_series(1,20000) i;
        ANALYZE k_job_event; ANALYZE k_operation; ANALYZE k_job; ANALYZE k_notification;
    """)
    def explain(label, statement):
        prefix = "EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) "
        scalar(db, prefix + statement)
        runs = [scalar(db, prefix + statement)[0] for _ in range(5)]
        sample = sorted(runs, key=lambda x: x["Execution Time"])[2]
        plan = sample["Plan"]

        def indexes(node):
            return ([node["Index Name"]] if "Index Name" in node else []) + [
                i for c in node.get("Plans", []) for i in indexes(c)]
        summary = dict(path=label, indexes=indexes(plan), rows=plan["Actual Rows"],
                       buffers=plan["Shared Hit Blocks"] + plan["Shared Read Blocks"],
                       median_ms=sample["Execution Time"])
        print(json.dumps(summary))
        return summary

    # UUIDs are fixture constants so the planner sees the same equality keys as a bound UUID.
    explain("event replay", """SELECT sequence, data FROM k_job_event
        WHERE job_id='00000000-0000-0000-0000-000000000026' AND sequence > 89750
        ORDER BY sequence LIMIT 50""")
    explain("operation list", """SELECT id,state,created_at FROM k_operation
        WHERE engagement_id='00000000-0000-0000-0000-000000000006' AND state='queued'
        ORDER BY created_at DESC,id LIMIT 50""")
    # Use a mixed-order cursor. Tuple comparison with a single direction skips tied rows.
    page = """SELECT created_at,id FROM k_operation WHERE engagement_id=pg_temp.u(6)
              AND state='queued' """
    sort = " ORDER BY created_at DESC,id LIMIT 17"
    rows = list(db.execute(page + sort))
    stamp, key = rows[-1]
    rows += list(db.execute(page + "AND (created_at<%s OR (created_at=%s AND id>%s))" + sort,
                            (stamp, stamp, key)))
    require(rows == list(db.execute(page + " ORDER BY created_at DESC,id LIMIT 34")), "tie break failed")
    print("Pagination: two 17-row pages, identical timestamps, no gaps or duplicates")
    explain("queue claim", """SELECT id FROM k_job WHERE queue='short' AND state='queued' AND available_at<=now()
        ORDER BY priority,available_at,id LIMIT 8 FOR UPDATE SKIP LOCKED""")
    explain("unread", """SELECT id FROM k_notification
        WHERE recipient_id='00000000-0000-0000-0000-000000000002' AND read_at IS NULL
        ORDER BY created_at DESC,id LIMIT 30""")
    cleanup = """SELECT id FROM k_notification WHERE read_at < now()-interval '30 days' AND alert_id IS NULL
                 ORDER BY read_at,id LIMIT 100"""
    db.execute("BEGIN")
    try:
        exists = scalar(db, "SELECT to_regclass('kashif_spec.k_notification_ix3') IS NOT NULL")
        if exists:
            db.execute("DROP INDEX kashif_spec.k_notification_ix3")
        a = explain("retention without index", cleanup)
        db.execute("""CREATE INDEX k_notification_ix3 ON k_notification (read_at,id)
                      WHERE read_at IS NOT NULL AND alert_id IS NULL""")
        b = explain("retention indexed", cleanup)
        print("Retention bytes", scalar(db, "SELECT pg_relation_size('k_notification_ix3')"))
        require(a["rows"] == b["rows"] == 100, "retention coverage")
    finally:
        db.execute("ROLLBACK")


def catalog(db, spec):
    """Cross-check the generated dictionary against the engine, not just the DDL parser."""
    rels = set(spec)
    expected_fk = {(n, label) for n, t in spec.items() for label, *_ in t["links"]}
    expected_triggers = {(n, label) for n, t in spec.items() for label in t["triggers"]}
    expected_indexes = {(n, ix.split()[0]) for n, t in spec.items() for ix in t["indexes"]}
    real_triggers = set(db.execute("""SELECT c.relname,t.tgname FROM pg_trigger t
        JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal
        AND t.tgenabled <> 'D' AND c.relnamespace='kashif_spec'::regnamespace""").fetchall())
    require(real_triggers == expected_triggers, real_triggers ^ expected_triggers)
    real_fk = set(db.execute("""SELECT c.relname,k.conname FROM pg_constraint k
        JOIN pg_class c ON c.oid=k.conrelid WHERE k.contype='f' AND k.convalidated
        AND c.relnamespace='kashif_spec'::regnamespace""").fetchall())
    require(real_fk == expected_fk, real_fk ^ expected_fk)
    ix = set(db.execute("""SELECT tablename,indexname FROM pg_indexes
        WHERE schemaname='kashif_spec'""").fetchall())
    require(expected_indexes <= ix, expected_indexes - ix)
    missing = db.execute("""SELECT k.conname FROM pg_constraint k
        WHERE k.contype='f' AND k.connamespace='kashif_spec'::regnamespace AND NOT EXISTS (
            SELECT 1 FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid
            JOIN pg_am am ON am.oid=i.relam WHERE am.amname='btree' AND x.indisvalid
            AND x.indrelid=k.conrelid AND x.indpred IS NULL AND x.indkey[0]=k.conkey[1])""").fetchall()
    require(not missing, missing)
    # Mutual reachability gives strongly connected components. Self-references are separate.
    graph = {n: {dest for _, _, dest, _ in t["links"]} for n, t in spec.items()}
    def reach(n):
        seen, work = set(), [n]
        while work:
            node = work.pop()
            if node not in seen:
                seen.add(node)
                work.extend(graph[node] - seen)
        return seen

    closure = {n: reach(n) for n in rels}
    components = {tuple(sorted(m for m in closure[n] if n in closure[m])) for n in rels}
    cycles = sorted(c for c in components if len(c) > 1)
    print("Multi-table cycles", cycles, "self-links", sorted(n for n in rels if n in graph[n]))
    print("Validated FK", len(real_fk), "triggers", len(real_triggers), "indexes",
          len(expected_indexes), "physical total", len(ix), "missing FK leading key", len(missing))


if __name__ == "__main__":
    metadata = build_dictionary.build()["tables"]
    with disposable() as (db, params):
        load_fixtures(db)
        catalog(db, metadata)
        require(integrity(db), "prohibited writes succeeded")
        positive(db)
        orm_probe(params, metadata)
        parallel_cases(db, params)
        plans(db)
    print("DB03 OK")
