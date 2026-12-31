"""Regression tests for the disposable broker verifier, without AMQP or a database."""
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/"apps/server"))
for key, value in dict(DJANGO_SETTINGS_MODULE="config.settings", KASHIF_ENV="test",
                       KASHIF_DB_PORT="5432", KASHIF_DB_ROLE="runtime",
                       KASHIF_SECRET_KEY="unit", KASHIF_DB_PASSWORD="unit").items():
    os.environ.setdefault(key,value)
import django
django.setup()
from workflow.management.commands import samples
from workflow.envelope import encode


class DeliveryTests(unittest.TestCase):
    def test_restart_drains_reader_and_model_before_replacing_worker(self):
        readers, advisor = Mock(), Mock()
        work = Mock()
        readers.active = {"xml":work}
        work.done.return_value = False
        advisor.pending = None
        self.assertFalse(samples.drained(readers,advisor))
        work.done.return_value = True
        advisor.pending = Mock()
        self.assertFalse(samples.drained(readers,advisor))
        advisor.pending = None
        self.assertTrue(samples.drained(readers,advisor))

    def test_local_work_and_heartbeat_without_transport(self):
        sampler, advisor, readers = Mock(), Mock(), Mock()
        sampler.monitor.gate.permit.return_value = True
        with patch.object(samples, "prepare_next") as prepare, patch.object(samples, "publish_next") as publish, \
                patch.object(samples, "recover") as recover, patch("remediation.expiry.process_expiries") as expire, \
                patch.object(samples.broker, "channel", side_effect=AssertionError("unexpected AMQP")), \
                patch.object(samples.settings, "ENVIRONMENT", "desktop"), patch.object(samples, "Path") as path:
            due = samples.local_tick(sampler, advisor, readers, 0)
            prepare.assert_called_once()
            publish.assert_called_once()
            readers.tick.assert_called_once()
            advisor.tick.assert_called_once_with(admit=True)
            path.return_value.touch.assert_called_once()
            sampler.monitor.gate.permit.return_value = False
            samples.local_tick(sampler, advisor, readers, due)
            prepare.assert_called_once()
            publish.assert_called_once()
            readers.tick.assert_called_once()
            advisor.tick.assert_called_with(admit=False)
            recover.assert_called_once()
            expire.assert_called_once()
            self.assertEqual(path.return_value.touch.call_count, 2)

    @patch.object(samples.outbox, "reserve", return_value=None)
    def test_retry_before_commit_and_duplicate_after_commit(self, reserve):
        channel = Mock()
        job, message = uuid4(), uuid4()
        channel.basic_get.return_value = (Mock(delivery_tag=1,redelivered=True),
                                          Mock(message_id=str(message)),encode(job))
        committed = set()
        with patch.object(samples, "step", side_effect=["busy","done","duplicate","done"]):
            samples.cycle(channel,committed)
            self.assertEqual(committed,set())
            samples.cycle(channel,committed)
            self.assertEqual(committed,{(job,message)})
            self.assertEqual(channel.basic_reject.call_count,2)
            samples.cycle(channel,committed)
            channel.basic_ack.assert_called_once_with(1)
            with self.assertRaisesRegex(RuntimeError,"Duplicate delivery"):
                samples.cycle(channel,committed)
            channel.basic_ack.assert_called_once_with(1)
