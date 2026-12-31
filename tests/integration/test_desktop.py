"""The desktop profile has fixed service names and cannot redirect a host deployment."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/server"))
from config.environment import database_config


class DesktopTests(unittest.TestCase):
    def test_worker_can_start_without_broker(self):
        services = (ROOT/"compose.yaml").read_text("utf8")
        worker = services.split("\n  worker:\n", 1)[1].split("\n  archives:\n", 1)[0]
        self.assertNotIn("broker:", worker)
        self.assertIn("reader: {condition: service_healthy}", worker)
        self.assertIn("setup: {condition: service_completed_successfully}", worker)
        self.assertIn("/tmp/worker-ready", worker)

    def test_broker_bootstrap_owns_its_cookie_before_healthcheck(self):
        for name in ("compose.yaml","infrastructure/compose.yaml"):
            check = next(line for line in (ROOT/name).read_text("utf8").splitlines()
                         if "rabbitmq-diagnostics" in line)
            self.assertIn("test -s /var/lib/rabbitmq/.erlang.cookie &&", check)

    def test_only_desktop_selects_private_database(self):
        base = dict(KASHIF_DB_PORT="5432", KASHIF_DB_ROLE="runtime", KASHIF_DB_PASSWORD="test",
                    KASHIF_DB_HOST="external")
        for profile in ("test", "development", "demo", "desktop"):
            config = database_config(dict(base, KASHIF_ENV=profile))
            self.assertEqual(config["HOST"], "db" if profile=="desktop" else "127.0.0.1")
            self.assertEqual(config["USER"], f"kashif_{profile}_runtime")

    def test_no_engine_or_public_database(self):
        compose = (ROOT/"compose.yaml").read_text("utf8")
        self.assertNotIn("docker.sock", compose)
        self.assertNotIn("privileged:", compose)
        self.assertEqual(compose.count("ports:"), 1)
        self.assertIn("127.0.0.1:", compose)
        self.assertIn("network_mode: none", compose)
        self.assertIn("service_completed_successfully", compose)
        self.assertIn("service_healthy", compose)
        self.assertTrue((ROOT/"Start-Kashif.cmd").is_file())
        self.assertTrue((ROOT/"Start-Kashif.sh").is_file())
