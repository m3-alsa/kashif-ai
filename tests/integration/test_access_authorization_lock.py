"""Lock-order regression coverage for authorization-dependent reads."""
import os
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import Mock, call, patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/server"))
for key, value in dict(DJANGO_SETTINGS_MODULE="config.settings", KASHIF_ENV="test",
                       KASHIF_DB_PORT="5432", KASHIF_DB_ROLE="runtime",
                       KASHIF_SECRET_KEY="unit", KASHIF_DB_PASSWORD="unit").items():
    os.environ.setdefault(key, value)
import django

django.setup()

from access import services
from access.models import Account


class AuthorizationLockTests(unittest.TestCase):
    def authorize(self, action, role):
        events = []
        account = SimpleNamespace(
            pk=uuid4(), is_active=True, must_change_password=False,
            role=role, session_epoch=3,
        )
        live = SimpleNamespace(id=uuid4())
        request = SimpleNamespace(
            user=SimpleNamespace(pk=account.pk, is_authenticated=True),
            session=SimpleNamespace(session_key="session-key"),
        )
        locked = Mock()
        locked.get.side_effect = lambda **unused: events.append("account") or account
        sessions = Mock()
        sessions.filter.return_value.first.return_value = live
        with patch.object(
            services, "lock_directory",
            side_effect=lambda **mode: events.append(("directory", mode)),
        ), patch.object(
            services.Account.objects, "select_for_update", return_value=locked,
        ), patch.object(
            services.ActiveSession.objects, "filter", sessions.filter,
        ), patch.object(services, "digest", return_value="key"):
            self.assertEqual(services.authorize(request, action, None), (account, live))
        return events

    def test_collection_read_locks_shared_directory_before_account(self):
        events = self.authorize("findings", Account.Role.ANALYST)
        self.assertEqual(events[:2], [("directory", {"shared": True}), "account"])

    def test_revocation_locks_exclusive_directory_before_account(self):
        events = self.authorize("revoke", Account.Role.MANAGER)
        self.assertEqual(events[:2], [("directory", {}), "account"])

    def test_directory_lock_selects_postgresql_mode(self):
        cursor = Mock()
        context = Mock()
        context.__enter__ = Mock(return_value=cursor)
        context.__exit__ = Mock(return_value=False)
        with patch.object(services.connection, "cursor", return_value=context):
            services.lock_directory(shared=True)
            services.lock_directory()
        self.assertEqual(
            cursor.execute.call_args_list,
            [
                call("SELECT pg_advisory_xact_lock_shared(31001)"),
                call("SELECT pg_advisory_xact_lock(31001)"),
            ],
        )


if __name__ == "__main__":
    unittest.main()
