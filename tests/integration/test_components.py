"""Public component settings never accept private or ambiguous fields."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from operations.public import exposed, parse_options


class ComponentOptions(unittest.TestCase):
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
