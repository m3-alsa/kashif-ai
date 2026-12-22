"""Fast configuration checks run without Docker, credentials or a database."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from config.environment import database_config, environment_name
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import local


class EnvironmentTests(unittest.TestCase):
    def test_rejected_commands_do_not_touch_docker_or_local_secrets(self):
        for name, action in (("other", "up"), ("demo", "verify"), ("development", "verify"),
                             ("test", "up"), ("test", "serve"), ("test", "stop")):
            with self.subTest(name=name, action=action), patch.object(sys, "argv", ["local", name, action]), \
                    patch("sys.stderr"), patch("local.credentials") as credentials, \
                    patch("local.subprocess.check_output") as engine, self.assertRaises(SystemExit):
                try:
                    local.main()
                finally:
                    engine.assert_not_called()
                    credentials.assert_not_called()

    def test_database_identity_and_loopback_are_fixed(self):
        for name in ("development", "test", "demo"):
            for role in ("migrator", "runtime"):
                cfg = database_config(dict(KASHIF_ENV=name, KASHIF_DB_ROLE=role,
                                           KASHIF_DB_PORT="49155", KASHIF_DB_PASSWORD="fixture",
                                           DATABASE_URL="ignored", PGHOST="ignored", PGDATABASE="ignored"))
                self.assertEqual(cfg["NAME"], "kashif_" + name)
                self.assertEqual(cfg["USER"], cfg["NAME"] + "_" + role)
                self.assertEqual(cfg["HOST"], "127.0.0.1")

    def test_database_parameters_fail_closed(self):
        valid = dict(KASHIF_ENV="demo", KASHIF_DB_ROLE="runtime",
                     KASHIF_DB_PORT="49155", KASHIF_DB_PASSWORD="fixture")
        for key, value in (("KASHIF_DB_PASSWORD", ""), ("KASHIF_DB_PORT", "0"),
                           ("KASHIF_DB_PORT", "70000"), ("KASHIF_DB_ROLE", "postgres")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                database_config({**valid, key: value})

    def test_rejects_missing_or_unknown_environment(self):
        for value in (None, "", "production", "Dev", "test ", "../demo"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                environment_name(value)

    def test_only_explicit_names_are_accepted(self):
        for value in ("development", "test", "demo"):
            self.assertEqual(environment_name(value), value)
