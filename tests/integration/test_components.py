"""Public component settings never accept private or ambiguous fields."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from operations.public import exposed, parse_options


class ComponentOptions(unittest.TestCase):
    def test_control_scope_and_freshness(self):
        from operations.maintenance import action_for, due, status
        from datetime import datetime, timedelta, timezone
        now = datetime.now(timezone.utc)
        self.assertEqual(action_for("foundation.samples", "desktop"), "restart_worker")
        self.assertEqual(action_for("foundation.broker", "desktop"), "reconnect_broker")
        for code, env in [("assistant.local","desktop"), ("reader.foo","desktop"), ("foundation.samples","test")]:
            self.assertIsNone(action_for(code, env))
        value = {"maintenance_at": now.isoformat()}
        before = now-timedelta(seconds=1)
        after = now+timedelta(seconds=1)
        self.assertTrue(due(value,before,after))
        self.assertFalse(due(value,after,after))
        self.assertFalse(due(value,before,now+timedelta(minutes=6)))
        self.assertFalse(due(value,before,before))
        self.assertEqual(status(value,None,after),"pending")
        self.assertEqual(status(value,before.isoformat(),after),"pending")
        self.assertEqual(status(value,after.isoformat(),after),"observed")
        self.assertEqual(status(value,None,now+timedelta(minutes=6)),"expired")
        self.assertEqual(status(value,(now+timedelta(minutes=6)).isoformat(),now+timedelta(minutes=6)),"expired")

    def test_round_trip(self):
        defaults = exposed({"private": "internal"})
        self.assertEqual(parse_options(defaults), {"sample_interval_seconds": 30, "stale_after_seconds": 300})
        self.assertEqual(parse_options([{"key": "sample_interval_seconds", "value": "15"}]),
                         {"sample_interval_seconds": 15})

    def test_strict(self):
        option = {"key": "sample_interval_seconds", "value": "60"}
        for inputs in (None, {}, [option, option], [dict(option, key="reader_profile_id")],
                       [dict(option, value=60)], [dict(option, value="1")], [dict(option, path="x")]):
            with self.assertRaises(ValueError):
                parse_options(inputs)
