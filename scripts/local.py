"""Manage dedicated local databases. Test clusters live only for one verification."""
import argparse
import hmac
import time
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import sys

ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "apps/server"
sys.path.insert(0, str(SERVER))
from config.environment import ENVIRONMENTS, environment_name


def credentials(name):
    """Test secrets never touch disk. Reuse local secrets only within one environment."""
    path = ROOT / ".local" / f"{name}.json"
    if name != "test" and path.is_file():
        return json.loads(path.read_text(encoding="utf8"))
    values = {key: secrets.token_urlsafe(48)
              for key in ("admin", "migrator", "runtime", "django")}
    if name != "test":
        path.parent.mkdir(mode=0o700, exist_ok=True)
        with path.open("x", encoding="utf8") as stream:
            json.dump(values, stream)
    return values


def archive_secret(name):
    """Keep the independent recovery key out of database credentials and delivery files."""
    if name=="test":
        return secrets.token_hex(32)
    from operations.archive import direct
    root = direct(ROOT/".local"/"recovery-keys"/name)
    path = direct(root/"archive-v2.key")
    if not path.exists():
        archives = direct(ROOT/".local"/name/"archives")
        if root.exists() or any(archives.glob("*/manifest.enc")):
            raise RuntimeError("Missing archive key. Restore the authorized recovery key before starting.")
        root.mkdir(parents=True,mode=0o700)
        if os.name=="nt":
            import csv
            import re
            system = Path(os.environ["SystemRoot"])/"System32"
            identity = subprocess.check_output([system/"whoami.exe","/user","/fo","csv","/nh"])
            sid = next(csv.reader([identity.decode("ascii",errors="replace")]))[-1]
            if not re.fullmatch(r"S-1-[0-9-]+",sid):
                raise RuntimeError("Cannot determine the local key owner")
            # Apply a private ACL only to the newly created directory before writing a key.
            subprocess.run([system/"icacls.exe",root,"/inheritance:r","/grant:r","*"+sid+":(OI)(CI)F"],
                           stdout=subprocess.DEVNULL,check=True)
        with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"wb") as stream:
            stream.write(secrets.token_bytes(32))
    if not path.is_file() or path.stat().st_size!=32:
        raise RuntimeError("Invalid archive key. Recover the original key before continuing.")
    return path.read_bytes().hex()


def provision(db, port, keys, *, host="127.0.0.1"):
    """Use the transient bootstrap connection only to grant distinct local roles."""
    import psycopg
    from psycopg import sql

    with psycopg.connect(host=host, port=port, dbname=db, user="postgres",
                         password=keys["admin"], connect_timeout=5, sslmode="disable") as conn:
        if conn.info.server_version // 10000 != 17 or conn.info.dbname != db:
            raise RuntimeError("Unexpected database identity or version")
        if db == "kashif_test" and conn.execute(
            "SELECT 1 FROM pg_tables WHERE schemaname='public'"
        ).fetchone():
            raise RuntimeError("Test database must be fresh")
        for suffix in ("migrator", "runtime", "worker"):
            role = db + "_" + suffix
            if not conn.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (role,)).fetchone():
                conn.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(
                    sql.Identifier(role), sql.Literal(keys[suffix])))
        owner, app = (sql.Identifier(db + "_" + s) for s in ("migrator", "runtime"))
        conn.execute(sql.SQL("ALTER DATABASE {} OWNER TO {}").format(sql.Identifier(db), owner))
        conn.execute(sql.SQL("GRANT USAGE ON SCHEMA public TO {}").format(app))
        # Grant table access only after migrations. Django's migration history stays private.
        print("PostgreSQL", conn.info.server_version, "database", db, flush=True)


def grant_roles(db, host, port, keys):
    """Grant only the same post-migration capabilities on host and Compose."""
    import psycopg
    from psycopg import sql
    with psycopg.connect(host=host, port=port, dbname=db, user=db + "_migrator",
                         password=keys["migrator"], connect_timeout=5, sslmode="disable") as conn:
        # Django's development server checks migration history at startup.
        conn.execute(sql.SQL("GRANT SELECT ON django_migrations TO {}")
                     .format(sql.Identifier(db + "_runtime")))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_account TO {}")
                     .format(sql.Identifier(db + "_runtime")))
        runtime = sql.Identifier(db + "_runtime")
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE, DELETE ON django_session, "
                             "k_active_session TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_request_record TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_audit_event TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_dictionary_version, "
                             "k_dictionary_entry TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_client, k_authorization, "
                             "k_engagement, k_assignment TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_scope_version TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (version,settings,state,reason,published_id) "
                             "ON k_reader_proposal TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_task, k_view_preference TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE, DELETE ON k_operation TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, DELETE ON k_dependency TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_reader_profile, "
                             "k_profile_version TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_health_measurement TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (active,settings,release,version) ON k_component TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT (released_at,expires_at) ON k_job_lease TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_decision_context, k_workflow_decision, "
                             "k_job_event, k_outbox_event TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_job, k_attempt TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_effect TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_notification TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, UPDATE (version,acknowledged_at,acknowledged_by_id) ON k_alert TO {}").format(runtime))
        worker = sql.Identifier(db + "_worker")
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (last_used_at,revoked_at) "
                             "ON k_import_grant TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_batch TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_receipt, k_working_copy, k_integrity_check TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (state,version) "
                             "ON k_storage_reservation TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (current_reading_id, version) "
                             "ON k_reading_context TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_reading, k_application_decision TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_observation, k_reading_issue TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_recommendation TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_report_review TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_report_change TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_report_change TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (revoked_at,last_used_at,host,host_version,protocol,"
                             "read_tested,cancel_tested,pending_id,pending_resource,pending_until,model_version,snapshot) "
                             "ON k_mcp_grant TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (state,ended_at,version,reason) ON k_suggestion_request TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (choice,reviewer_id,decided_at,version) ON k_suggestion_item TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, UPDATE (state,ended_at,version,reason) ON k_suggestion_request TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, UPDATE (proposal,version) ON k_suggestion_item TO {}").format(worker))
        # PostgreSQL requires an UPDATE column for the receipt trigger's FOR SHARE lock.
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_restore_attempt TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_restore_check TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_backup_schedule TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_backup_attempt TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_backup_bundle, k_manifest_item TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, UPDATE (id) ON k_report_version TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_delivery TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE(version,current_due,state,closed_at) ON k_followup_cycle TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_return_decision TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE(version,reviewer_id,authority_id,outcome,reason,decided_at) ON k_verification TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_due_change TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE(version,approver_id,authority_id,state,proof_ref,decided_at,decision_reason,revoked_at,revoke_reason) ON k_risk_acceptance TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT(id,cycle_id,state,ends_at) ON k_risk_acceptance TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE(version,ends_at) ON k_followup_assignment TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT UPDATE (working_text, editor_id, updated_at, version) ON k_report TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_report_template TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_report_pdf TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT (edition_id), UPDATE (content) ON k_report_pdf TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT ON k_report, k_report_version, k_recommendation, k_review_decision, "
                             "k_snapshot, k_snapshot_item TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE(version,state,draft,cancellation_reason,completed_at) ON k_report_correction TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, UPDATE(version,state,draft,replacement_id,completed_at) ON k_report_correction TO {}").format(worker))
        conn.execute(sql.SQL("GRANT UPDATE(version,body,storage_key,replaced_at) ON k_report_version TO {}").format(worker))
        conn.execute(sql.SQL("GRANT UPDATE (version,updated_at,working_text,editor_id) ON k_report TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_decision_context, k_report_version TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_review_decision, k_review_note, k_report TO {}").format(runtime))
        # PostgreSQL requires one UPDATE privilege for row locks. History triggers prohibit mutations.
        conn.execute(sql.SQL("GRANT UPDATE (id) ON k_draft_version, k_snapshot TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_working_draft, k_draft_version, "
                             "k_snapshot, k_snapshot_item TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT UPDATE (editor_id,version,body,updated_at) ON k_working_draft TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_dictionary_proposal, k_knowledge_batch, "
                             "k_knowledge_row, k_reference_revision, k_enrichment, k_deadline_policy TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT UPDATE (version,state,entry_id,reviewer_id,reason,decided_at) "
                             "ON k_dictionary_proposal TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT UPDATE (version,state,applied_at,applied_by_id,metadata) "
                             "ON k_knowledge_batch TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_finding_decision, k_match_decision TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT UPDATE (version, verdict, priority, asset_id) ON k_finding TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_finding, k_occurrence, k_field_source, k_batch_comparison TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_asset, k_service, k_asset_source TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_asset_relation, k_relation_source TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_operation_input, k_reading_context TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_output TO {}").format(runtime))
        conn.execute(sql.SQL("GRANT SELECT ON k_receipt, k_batch, k_reading_context, k_operation_input TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_output TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (state, counts, ended_at, version) "
                             "ON k_reading TO {}").format(worker))
        conn.execute(sql.SQL("GRANT INSERT, SELECT ON k_observation, k_reading_issue TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT (id, actor_id, period_key) ON k_request_record TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, UPDATE ON k_working_copy TO {}").format(worker))
        conn.execute(sql.SQL("GRANT INSERT, SELECT ON k_integrity_check TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (state,version) "
                             "ON k_storage_reservation TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, UPDATE ON k_operation, k_task TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE ON k_attempt TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT ON k_engagement, k_assignment, k_scope_version, k_client, "
                             "k_authorization, k_dependency, k_profile_version, k_reader_profile TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT (id,is_active,role) ON k_account TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT ON k_notification TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE (version,resolved_at) ON k_alert TO {}").format(worker))
        conn.execute(sql.SQL("GRANT SELECT ON django_migrations TO {}").format(worker))
        conn.execute(sql.SQL(
            "GRANT SELECT, INSERT, UPDATE ON k_job, k_job_lease, k_component, "
            "k_outbox_event, k_publish_attempt TO {}").format(worker))
        conn.execute(sql.SQL(
            "GRANT SELECT, INSERT ON k_effect, k_job_event, k_audit_event, "
            "k_health_measurement TO {}").format(worker))


def check_demo_asset(opener, url, ref, expected):
    """Retry a stalled loopback GET once. A byte mismatch is always a hard failure."""
    from urllib.error import URLError

    for attempt in range(2):
        try:
            with opener.open(url + ref, timeout=5) as asset:
                if not expected or asset.read(len(expected) + 1) != expected:
                    raise RuntimeError("Missing or incomplete console asset: " + ref)
                return
        except (TimeoutError, URLError) as exc:
            if isinstance(exc, URLError) and not isinstance(exc.reason, TimeoutError):
                raise
            if attempt:
                raise RuntimeError("Repeated timeout reading console asset: " + ref) from exc
            print("Retrying stalled console asset: " + ref, flush=True)


def supervised_demo(frontend, worker, archive, checking):
    """Keep the console and both restricted workers together for the life of this terminal."""
    import socket
    from urllib.request import ProxyHandler, build_opener

    url = "http://127.0.0.1:8012"
    opener = build_opener(ProxyHandler({}))
    processes = []

    def worker_ready():
        # A live child can still be retrying the broker. Wait for a measurement from this run.
        import psycopg
        with psycopg.connect(host="127.0.0.1", port=frontend["KASHIF_DB_PORT"], dbname="kashif_demo",
                             user="kashif_demo_runtime", password=frontend["KASHIF_DB_PASSWORD"],
                             connect_timeout=5, sslmode="disable") as connection:
            return connection.execute(
                "SELECT EXISTS(SELECT 1 FROM k_health_measurement m JOIN k_component c "
                "ON c.id = m.component_id WHERE c.code = 'foundation.samples' AND m.measured_at >= to_timestamp(%s))",
                (started,)).fetchone()[0]

    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 8012))
    try:
        started = time.time()
        for env, command in (
            (frontend, ["serve.py"]),
            (worker, ["manage.py", "samples"]),
            (archive, ["manage.py", "archives"]),
        ):
            processes.append(subprocess.Popen(
                [sys.executable, "-B", str(SERVER / command[0]), *command[1:]], env=env, cwd=ROOT))
        heartbeat = ROOT / ".local/demo/archives/.service"
        until = time.monotonic() + 60
        while time.monotonic() < until:
            if any(p.poll() is not None for p in processes):
                raise RuntimeError("Demo service stopped early")
            if heartbeat.exists() and heartbeat.stat().st_mtime >= started:
                try:
                    with opener.open(url + "/health/ready/", timeout=2) as response:
                        if json.load(response).get("ready") is True and worker_ready():
                            break
                except OSError:
                    pass
            time.sleep(.5)
        else:
            raise RuntimeError("The console, sample worker or archive service did not become ready")
        if checking:
            from html.parser import HTMLParser

            class Assets(HTMLParser):
                def handle_starttag(self, tag, attrs):
                    if tag in ("link", "script"):
                        ref = dict(attrs).get("src" if tag == "script" else "href", "")
                        if not ref.startswith(("/assets/", "/favicon.ico")):
                            raise RuntimeError("Non-local asset")
                        expected = (ROOT / "apps/web/dist" / ref.lstrip("/")).read_bytes()
                        check_demo_asset(opener, url, ref, expected)

            with opener.open(url + "/composer?task=new", timeout=5) as page:
                shell = page.read().decode()
                if "/assets/" not in shell:
                    raise RuntimeError("Missing console")
                Assets().feed(shell)
            print("Standalone demo, database, deep link, assets, worker measurement and archive heartbeat OK", flush=True)
            return
        print("Open " + url + "/  |  Ctrl+C to end this demo session.", flush=True)
        while all(p.poll() is None for p in processes):
            time.sleep(1)
        raise RuntimeError("A demo service stopped unexpectedly")
    except KeyboardInterrupt:
        if checking:
            raise
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
        for process in processes:
            process.wait(timeout=15)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("environment", choices=ENVIRONMENTS)
    modes = ("archives", "submit", "worker", "publisher", "status", "samples")
    parser.add_argument("action", choices=["verify", "up", "stop", "serve", "bootstrap", "check-files", "launch", "demo-check", *modes])
    parser.add_argument("--once", action="store_true", help="One publisher or worker iteration")
    parser.add_argument("--browser", action="store_true", help="Exercise the built web UI in the disposable test")
    parser.add_argument("--fleet-file", type=Path, help="Run the disposable R3 approval probe with the known fleet sample")
    parser.add_argument("--mapped-only", action="store_true", help="Only test mapped evidence in a disposable engagement")
    parser.add_argument("--desktop-pdf", action="store_true", help="Test with the desktop WeasyPrint engine on PATH")
    parser.add_argument("--journey-only", action="store_true", help="Verify the proposal-to-delivery journey in a disposable engagement")
    parser.add_argument("--broker-outage", action="store_true", help="Freeze only the disposable broker during --journey-only")
    parser.add_argument("--pressure-only", action="store_true", help="Exercise S18 in the disposable project")
    parser.add_argument("--authority-races", action="store_true", help="Exercise S28 against a disposable database")
    parser.add_argument("--handoff", action="store_true", help="Run isolated assignment transfer journey")
    parser.add_argument("--ui-only", action="store_true",
                        help="Skip the reversible schema rehearsal during isolated browser iterations")
    parser.add_argument("--archive-only",action="store_true",help="Test backup and recovery on a disposable deployment")
    args = parser.parse_args()
    if args.desktop_pdf and (args.environment != "test" or args.action != "verify"):
        parser.error("--desktop-pdf requires test verify")
    if args.broker_outage and not args.journey_only:
        parser.error("--broker-outage requires test verify --journey-only")
    launching = args.action in ("launch", "demo-check")
    if launching and args.environment != "demo":
        parser.error("The standalone console only runs in demo")
    if args.archive_only and (args.action!="verify" or args.browser):
        parser.error("--archive-only is exclusive to test verify")
    if args.journey_only and (args.environment!="test" or args.action!="verify" or args.browser or args.fleet_file
                              or args.archive_only or args.authority_races or args.pressure_only or args.mapped_only):
        parser.error("--journey-only is exclusive to test verify")
    if args.mapped_only and (args.fleet_file or args.action != "verify" or args.browser or args.archive_only or args.authority_races or args.pressure_only):
        parser.error("--mapped-only is exclusive to test verify")
    if args.fleet_file and (args.action != "verify" or args.browser or args.archive_only or args.authority_races or args.pressure_only):
        parser.error("--fleet-file is exclusive to test verify")
    if args.pressure_only and (args.action != "verify" or args.browser or args.archive_only or args.authority_races):
        parser.error("--pressure-only is exclusive to test verify")
    if args.authority_races and (args.action != "verify" or args.browser or args.archive_only):
        parser.error("--authority-races is exclusive to test verify")
    if args.handoff and not args.ui_only:
        parser.error("--handoff requires --ui-only")
    if args.ui_only and not args.browser:
        parser.error("--ui-only requires test verify --browser")
    if args.browser and args.action != "verify":
        parser.error("--browser is restricted to test verify")
    if args.once and args.action not in ("publisher", "worker"):
        parser.error("--once requires publisher or worker")
    name = environment_name(args.environment)
    test = name == "test"
    if test != (args.action == "verify"):
        parser.error("Only test verify may run a disposable migration cycle")
    endpoint = subprocess.check_output(
        ["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], text=True
    ).strip()
    if os.environ.get("DOCKER_HOST") or not endpoint.startswith(("npipe://", "unix://")):
        parser.error("A local Docker engine is required")
    project = "kashif-" + name + ("-" + secrets.token_hex(8) if test else "")
    db = "kashif_" + name
    if name == "demo" and args.action == "stop" and not (ROOT / ".local/demo.json").exists():
        parser.error("No demo has been initialized in this folder")
    keys = credentials(name)
    # A second unpacked delivery must never adopt another demo's database or evidence directory.
    bundled = name == "demo" and (ROOT / "infrastructure/compose.offline.yaml").is_file()
    if bundled:
        project += "-" + hmac.digest(keys["admin"].encode(), b"demo.project", "sha256").hex()[:16]
    # Domain-separated keys keep existing D01.1 secrets and volumes compatible.
    for purpose in ("worker", "broker"):
        keys[purpose] = hmac.digest(keys["admin"].encode(), ("foundation:" + purpose).encode(),
                                    "sha256").hex()
    overlay = "test" if test else "persistent"
    compose = ["docker", "compose", "--project-name", project, "-f", "infrastructure/compose.yaml",
               "-f", f"infrastructure/compose.{overlay}.yaml"]
    if bundled:
        compose.extend(["-f", "infrastructure/compose.offline.yaml"])
    # Do not inherit an unrelated DSN, project override or PostgreSQL service file.
    base = {k: v for k, v in os.environ.items()
            if not k.startswith(("KASHIF_", "PG", "COMPOSE_", "DJANGO_"))}
    # Stable local ports let long-lived workers reconnect after a container restart.
    binding = {"test": "", "development": "15681", "demo": "15682"}[name]
    docker_env = dict(base, KASHIF_DATABASE=db, KASHIF_BOOTSTRAP_PASSWORD=keys["admin"],
                      KASHIF_MQ_BIND=binding,
                      KASHIF_MQ_PASSWORD=keys["broker"])

    def docker(*args, capture=False):
        return subprocess.run([*compose, *args], env=docker_env, cwd=ROOT, check=True,
                              stdout=subprocess.PIPE if capture else None, text=True).stdout

    if args.action == "stop":
        docker("stop", "db", "broker")
        return
    scratch = tempfile.TemporaryDirectory(prefix="kashif-check-") if test else None
    try:
        if args.action not in modes:
            # Browser fixtures now exercise the dedicated synthetic workflow queue.
            services = ["db", "broker"]
            docker("up", "-d", "--wait", "--wait-timeout", "120", *services)
        endpoint = docker("port", "db", "5432", capture=True).strip()
        host, port = endpoint.rsplit(":", 1)
        if host != "127.0.0.1" or not 1024 <= int(port) <= 65535:
            raise RuntimeError("Unexpected database endpoint")
        if args.action not in modes:
            provision(db, port, keys)
        common = dict(base, KASHIF_ENV=name, KASHIF_DB_PORT=port,
                      KASHIF_EVIDENCE_ROOT=str(Path(scratch.name) / "vault" if test else ROOT / ".local" / name / "vault"),
                      KASHIF_SECRET_KEY=keys["django"], PYTHONUTF8="1")

        if args.desktop_pdf:
            common["KASHIF_TEST_DESKTOP_PDF"] = "1"

        def broker_settings():
            address = docker("port", "broker", "5672", capture=True).strip()
            host, port = address.rsplit(":", 1)
            if host != "127.0.0.1" or not 1024 <= int(port) <= 65535:
                raise RuntimeError("Unexpected broker endpoint")
            release = "4.4.2"
            if test:
                actual = docker("exec", "-T", "broker", "rabbitmq-diagnostics", "-q",
                                "server_version", capture=True).strip()
                if actual != release:
                    raise RuntimeError("Broker version differs from pinned release")
                print("RabbitMQ", actual, flush=True)
            return dict(KASHIF_MQ_PASSWORD=keys["broker"], KASHIF_MQ_PORT=port,
                        KASHIF_MQ_RELEASE=release)

        def run(role, file, *args):
            env = dict(common, KASHIF_DB_ROLE=role, KASHIF_DB_PASSWORD=keys[role])
            if role == "worker":
                env.update(mq)
            subprocess.run([sys.executable, "-B", str(file), *args], env=env, cwd=ROOT, check=True)

        def sample_probe(file, *options, pressure=False):
            # Start a restricted worker only in the disposable project. No web credentials are shared.
            env = dict(common, KASHIF_DB_ROLE="worker", KASHIF_DB_PASSWORD=keys["worker"], **mq)
            command = [str(SERVER/"manage.py"), "samples"]
            if pressure:
                command = [str(ROOT/"tests/integration/pressure_worker.py"), scratch.name]
            with subprocess.Popen([sys.executable, "-B", *command], env=env, cwd=ROOT) as process:
                try:
                    try:
                        run("runtime", ROOT / "tests/integration" / file, *options)
                        if args.broker_outage:
                            run("runtime", ROOT / "tests/integration/broker_status_probe.py", "unavailable")
                    finally:
                        if args.broker_outage:
                            docker(*resume_broker)
                    if args.broker_outage:
                        run("runtime", ROOT / "tests/integration/broker_status_probe.py", "ready")
                    if process.poll() is not None:
                        raise RuntimeError("Sample worker exited")
                finally:
                    process.terminate()

        def manage(*args):
            run("migrator", SERVER / "manage.py", *args)

        if args.action=="archives" or args.archive_only or launching:
            # The web process and general worker never receive the archive authentication key.
            private = dict(common,KASHIF_DB_ROLE="migrator",KASHIF_DB_PASSWORD=keys["migrator"],
                KASHIF_ARCHIVE_DB=docker("ps","-q","db",capture=True).strip(),
                KASHIF_ARCHIVE_KEY=archive_secret(name),
                KASHIF_LEGACY_ARCHIVE_KEY=hmac.digest(keys["admin"].encode(),b"local.archive.v1","sha256").hex())
        if args.action=="archives":
            subprocess.run([sys.executable,"-B",str(SERVER/"manage.py"),"archives"],
                           env=private,cwd=ROOT,check=True)
            return
        if args.action in modes:
            # Submit depends only on the database, even while the broker is stopped.
            mq = {} if args.action == "submit" else broker_settings()
            flags = ["--once"] if args.once else []
            if args.action=="samples":
                run("worker", SERVER / "manage.py", "samples")
            else:
                run("worker", SERVER / "manage.py", "foundation", args.action, *flags)
            return

        manage("check")
        manage("makemigrations", "--check", "--dry-run")
        if test and not args.ui_only and not args.archive_only and not args.authority_races and not args.pressure_only and not args.fleet_file and not args.mapped_only and not args.journey_only:
            manage("sqlmigrate", "access", "0001")
            manage("migrate", "access", "0001", "--noinput")
            probe = ROOT / "tests/integration/schema_probe.py"
            baseline = Path(scratch.name) / "catalog.json"
            run("migrator", probe, "initial", str(baseline))
            manage("migrate", "operations", "0001", "--noinput")
            manage("migrate", "access", "0002", "--noinput")
            manage("migrate", "knowledge", "0001", "--noinput")
            manage("migrate", "access", "0003", "--noinput")
            manage("migrate", "evidence", "0001", "--noinput")
            manage("migrate", "workflow", "0002", "--noinput")
            manage("migrate", "workflow", "0003", "--noinput")
            manage("migrate", "access", "0006", "--noinput")
            manage("migrate", "access", "0005", "--noinput")
            manage("migrate", "operations", "0002", "--noinput")
            manage("migrate", "evidence", "0002", "--noinput")
            manage("migrate", "operations", "0003", "--noinput")
            manage("migrate", "evidence", "0004", "--noinput")
            manage("migrate", "evidence", "0007", "--noinput")
            manage("migrate", "evidence", "0004", "--noinput")
            manage("migrate", "findings", "0003", "--noinput")
            manage("migrate", "knowledge", "0002", "--noinput")
            manage("migrate", "operations", "0005", "--noinput")
            manage("migrate", "operations", "0004", "--noinput")
            manage("migrate", "operations", "0003", "--noinput")
            manage("migrate", "remediation", "0003", "--noinput")
            manage("migrate", "remediation", "0002", "--noinput")
            manage("migrate", "remediation", "0001", "--noinput")
            manage("migrate", "remediation", "zero", "--noinput")
            manage("migrate", "reviews", "0010", "--noinput")
            manage("migrate", "reviews", "0008", "--noinput")
            manage("migrate", "reviews", "0007", "--noinput")
            manage("migrate", "reviews", "0006", "--noinput")
            manage("migrate", "reviews", "0005", "--noinput")
            manage("migrate", "reviews", "0004", "--noinput")
            manage("migrate", "reviews", "0003", "--noinput")
            manage("migrate", "reviews", "0002", "--noinput")
            manage("migrate", "reviews", "0001", "--noinput")
            manage("migrate", "reviews", "zero", "--noinput")
            manage("migrate", "knowledge", "0001", "--noinput")
            manage("migrate", "findings", "zero", "--noinput")
            manage("migrate", "evidence", "0001", "--noinput")
            manage("migrate", "knowledge", "zero", "--noinput")
            manage("migrate", "workflow", "zero", "--noinput")
            manage("migrate", "access", "zero", "--noinput")
            run("migrator", probe, "empty")
        manage("migrate", "--noinput")
        manage("migrate", "--check")
        grant_roles(db, host, port, keys)
        if launching:
            checking = args.action == "demo-check"
            if not checking:
                run("runtime", SERVER / "manage.py", "bootstrap_manager", "--if-empty")
            # Only the archive process can authenticate snapshots. The web role cannot read this key.
            frontend = dict(common, KASHIF_DB_ROLE="runtime", KASHIF_DB_PASSWORD=keys["runtime"])
            worker = dict(common, KASHIF_DB_ROLE="worker", KASHIF_DB_PASSWORD=keys["worker"], **broker_settings())
            supervised_demo(frontend, worker, private, checking)
            return
        if args.archive_only:
            import psycopg
            # Two databases on the uniquely named tmpfs test cluster. Never clone,
            # rename or reconnect a persistent project, even if arguments change.
            if not test or not scratch or db!="kashif_test" or not project.startswith("kashif-test-"):
                raise RuntimeError("Disposable archive rehearsal required")
            def isolated_catalogue(empty):
                with psycopg.connect(host=host,port=port,dbname="postgres",user="postgres",autocommit=True,
                                     password=keys["admin"],connect_timeout=5,sslmode="disable") as admin:
                    if empty:
                        admin.execute("CREATE DATABASE kashif_empty TEMPLATE kashif_test OWNER kashif_test_migrator")
                    else:
                        # No application connections remain. Make the original unavailable.
                        admin.execute("ALTER DATABASE kashif_test RENAME TO kashif_lost")
                        admin.execute("ALTER DATABASE kashif_lost ALLOW_CONNECTIONS false")
                        admin.execute("ALTER DATABASE kashif_empty RENAME TO kashif_test")
            isolated_catalogue(True)
            for initial in (True,False):
                if not initial:
                    isolated_catalogue(False)
                with subprocess.Popen([sys.executable,"-B",str(SERVER/"manage.py"),"archives"],env=private,cwd=ROOT) as process:
                    try:
                        if initial:
                            mq = broker_settings()
                            sample_probe("archive_probe.py")
                        else:
                            run("runtime",ROOT/"tests/integration/lost_catalogue.py")
                    finally:
                        process.terminate()
                        process.wait(timeout=20)
            return
        if test:
            if args.mapped_only or args.journey_only:
                mq = broker_settings()
                run("runtime", ROOT / "tests/integration/dictionary_probe.py")
                if args.broker_outage:
                    # Freeze the listener too, to exercise a stalled AMQP handshake on the same port.
                    resume_broker = ("unpause", "broker")
                    try:
                        docker("pause", "broker")
                    except subprocess.CalledProcessError:
                        # Nested Docker may lack cgroup.freeze. Only suspend the pinned
                        # RabbitMQ VM inside this disposable project, never a host process.
                        if docker("exec", "-T", "broker", "cat", "/proc/1/comm", capture=True).strip() != "beam.smp":
                            raise
                        docker("kill", "--signal", "SIGSTOP", "broker")
                        resume_broker = ("kill", "--signal", "SIGCONT", "broker")
                option = "--journey-only" if args.journey_only else "--mapped-only"
                sample_probe("engagement_probe.py", "--broker-outage" if args.broker_outage else option)
                return
            if args.fleet_file:
                mq = broker_settings()
                run("runtime", ROOT / "tests/integration/dictionary_probe.py")
                sample_probe("engagement_probe.py", str(args.fleet_file.resolve(strict=True)))
                return
            if args.pressure_only:
                mq = broker_settings()
                sample_probe("pressure_probe.py", scratch.name, pressure=True)
                return
            if args.authority_races:
                mq = broker_settings()
                sample_probe("authority_probe.py")
                return
            if not args.ui_only:
                run("runtime", probe, "runtime", str(baseline))
            if args.browser:
                mq = broker_settings()
                if args.handoff:
                    sample_probe("browser_probe.py", "handoff")
                    return
                run("worker", ROOT / "tests/integration/recovery_probe.py", "browser-incident")
                sample_probe("browser_probe.py")
                return
            run("runtime", ROOT / "tests/integration/access_probe.py")
            run("runtime", ROOT / "tests/integration/dictionary_probe.py")
            run("runtime", ROOT / "tests/integration/knowledge_probe.py")
            run("runtime", ROOT / "tests/integration/profile_probe.py")
            health_probe = ROOT / "tests/integration/reader_health_probe.py"
            run("migrator", health_probe, "seed")
            run("runtime", health_probe, "verify")
            recovery = ROOT / "tests/integration/recovery_probe.py"
            mq = broker_settings()
            docker("stop", "broker")
            run("worker", recovery, "offline")
            run("runtime", ROOT / "tests/integration/alerts_probe.py")
            docker("up", "-d", "--wait", "--wait-timeout", "120", "broker")
            mq = broker_settings()
            run("worker", recovery, "recover")
            sample_probe("engagement_probe.py")
            expiry = ROOT / "tests/integration/expiry_probe.py"
            run("runtime", expiry, "seed")
            run("worker", expiry, "replay")
            run("worker", expiry, "replay")
            run("runtime", expiry, "check")
            run("migrator", ROOT / "tests/integration/topology_probe.py")
            run("worker", ROOT / "tests/integration/fairness_probe.py")
        if args.action == "check-files":
            run("runtime", SERVER / "manage.py", "shell", "-c",
                "from evidence.custody import discrepancies; print(discrepancies())")
        if args.action == "bootstrap":
            run("runtime", SERVER / "manage.py", "bootstrap_manager")
        if args.action == "serve":
            run("runtime", SERVER / "serve.py")
    finally:
        if test:
            # Unique per-run project, tmpfs only. Persistent projects never enter this block.
            docker("down", "--timeout", "10")
            scratch.cleanup()


if __name__ == "__main__":
    main()
