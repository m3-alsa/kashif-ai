"""A database clock correction must not invalidate broker acknowledgements."""
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
for key, value in dict(DJANGO_SETTINGS_MODULE="config.settings", KASHIF_ENV="test",
                       KASHIF_DB_PORT="5432", KASHIF_DB_ROLE="runtime",
                       KASHIF_SECRET_KEY="unit", KASHIF_DB_PASSWORD="unit").items():
    os.environ.setdefault(key, value)
import django
django.setup()
from workflow import outbox


class ConfirmationTimeTests(unittest.TestCase):
    def test_confirmation_never_precedes_locked_attempt_or_changes_on_replay(self):
        sent = datetime(2026, 12, 28, tzinfo=timezone.utc)
        for delta in (-1, 0, 2):
            with self.subTest(seconds=delta), patch.object(outbox, "OutboxEvent") as events, \
                    patch.object(outbox, "PublishAttempt") as attempts, \
                    patch.object(outbox, "now", return_value=sent + timedelta(seconds=delta)):
                event = events.objects.select_for_update.return_value.get.return_value
                event.configure_mock(version=4, confirmed_at=None)
                locked = attempts.objects.select_for_update.return_value.get.return_value
                locked.configure_mock(version=1, outcome="unknown", sent_at=sent)
                ref = Mock(pk=1, outbox_id=2)
                # Skip only the transaction wrapper. The two locked rows are stand-ins.
                outbox.record.__wrapped__(ref, "confirmed")
                outbox.record.__wrapped__(ref, "failed")
                expected = sent + timedelta(seconds=max(0, delta))
                self.assertEqual((locked.confirmed_at, event.confirmed_at), (expected, expected))
                self.assertEqual((locked.outcome, locked.version, event.version), ("confirmed", 2, 5))
                locked.save.assert_called_once()
                event.save.assert_called_once()
