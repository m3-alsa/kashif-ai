"""Compose-only initialization. Never put generated credentials in Compose or container logs."""
import json
import os
from pathlib import Path
import secrets
import sys
from time import sleep

DB = "kashif_desktop"
ACCOUNT = "24164341@su.edu.ye"
ROOT = Path("/setup")
FIRST = Path("/login/first-login.txt")


def save(path, data, owner=10001):
    tmp = path.with_suffix(".new")
    tmp.write_text(data, encoding="utf8")
    if os.getuid() == 0:
        os.chown(tmp, owner, owner)
    tmp.replace(path)


def seed():
    """The networkless initializer alone can write credentials for all roles."""
    for folder in (ROOT, FIRST.parent, Path("/data"), Path("/ipc")):
        os.chown(folder, 10001, 10001)
        folder.chmod(0o700)
    path = ROOT/"keys.json"
    if not path.exists():
        if Path("/data/.initialized").exists() or Path("/data/archives").exists():
            raise RuntimeError("Restore the original setup volume before starting")
        keys = {key:secrets.token_hex(32) for key in
                ("admin", "runtime", "migrator", "worker", "broker", "django", "archive", "legacy")}
        save(path, json.dumps(keys))
    keys = json.loads(path.read_text())
    save(Path("/database/password"), keys["admin"], 0)
    save(Path("/queue/rabbitmq.conf"),
         "default_user = foundation\ndefault_pass = "+keys["broker"]+"\n", 100)  # pinned Alpine RabbitMQ UID
    for service, role, extras in (("django","runtime",()), ("worker","worker",("broker",)),
                                   ("archives","migrator",("archive","legacy"))):
        save(Path("/"+service)/"config.json", json.dumps(
            {key:keys[key] for key in (role,"django",*extras)}))


def web_config(keys, role):
    os.environ.update(DJANGO_SETTINGS_MODULE="config.settings", KASHIF_DB_ROLE=role,
                      KASHIF_DB_PASSWORD=keys[role], KASHIF_SECRET_KEY=keys["django"])


def setup(show):
    import django
    from django.core.management import call_command
    from local import grant_roles, provision
    keys = json.loads((ROOT/"keys.json").read_text())
    if not show:
        provision(DB, 5432, keys, host="db")
    web_config(keys, "runtime" if show else "migrator")
    django.setup()
    if not show:
        call_command("migrate", interactive=False)
        grant_roles(DB, "db", 5432, keys)
    from access.models import Account
    from access.services import bootstrap
    if not show and not Account.objects.exists():
        # Keep the same random value if initialization stopped before commit.
        if not FIRST.exists():
            save(FIRST, secrets.token_urlsafe(24))
        bootstrap(ACCOUNT, "Kashif Manager", FIRST.read_text())
    if FIRST.exists():
        user = Account.objects.filter(login=ACCOUNT, is_active=True, must_change_password=True,
                                      role="manager").first()
        if not user or not user.check_password(FIRST.read_text()):
            FIRST.unlink()
        elif show:
            # The local GUI reads a one-off container's stdout with logging disabled.
            print(FIRST.read_text())
    if not show:
        Path("/data/.initialized").touch()


def run(service):
    role = {"django":"runtime", "worker":"worker", "archives":"migrator"}[service]
    keys = json.loads(Path("/keys/config.json").read_text())
    web_config(keys, role)
    if service == "worker":
        os.environ.update(KASHIF_MQ_PORT="5672", KASHIF_MQ_PASSWORD=keys["broker"],
                          KASHIF_MQ_RELEASE="4")
    if service == "archives":
        os.environ.update(KASHIF_ARCHIVE_KEY=keys["archive"], KASHIF_LEGACY_ARCHIVE_KEY=keys["legacy"],
                          KASHIF_ARCHIVE_DB="desktop")
    # Desktop can start existing containers concurrently, outside Compose's dependency order.
    import psycopg
    for _ in range(90):
        try:
            with psycopg.connect(host="db", dbname=DB, user=DB+"_"+role, password=keys[role],
                                 connect_timeout=3, sslmode="disable") as conn:
                conn.execute("SELECT 1 FROM django_migrations LIMIT 1")
            break
        except psycopg.Error:
            sleep(2)
    else:
        raise RuntimeError("Database not ready")
    cmd = (["apps/server/serve.py"] if service=="django" else
           ["apps/server/manage.py", "samples" if service=="worker" else "archives"])
    os.execv(sys.executable, [sys.executable, "-B", *cmd])


if __name__=="__main__":
    os.umask(0o077)
    action, = sys.argv[1:]
    if action=="seed":
        seed()
    elif action in ("setup", "welcome"):
        setup(action=="welcome")
    else:
        run(action)
