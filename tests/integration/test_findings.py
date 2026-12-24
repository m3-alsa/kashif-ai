"""Behaviour of stable source identities and evidence windows, offline."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from findings.rules import compare, identity


def batch(time=1, completeness="complete", items=("HQ",)):
    return SimpleNamespace(observed_at=time, observed_until=None, source="Reports",
                           completeness=completeness, coverage={"items": list(items)})


class FindingsTests(unittest.TestCase):
    def test_identity_needs_case_definition_and_exact_location(self):
        record = {"template-id": "F-17", "matched-at": "https://lab.test/orders?a=secret"}
        key = identity("case", record)
        self.assertEqual(key, identity("case", dict(record, title="Changed")))
        self.assertNotIn("secret", str(key))
        self.assertNotEqual(key, identity("other", record))
        for field in record:
            self.assertNotEqual(key, identity("case", {**record, field:record[field]+"x"}))

    def test_comparable_windows_separate_persistent_new_and_absent(self):
        result = compare(batch(), batch(2), {"A", "B"}, {"A", "C"}, True)
        self.assertEqual(result["scope"], "full")
        self.assertEqual(result["persistent"], ["A"])
        self.assertEqual(result["added"], ["C"])
        self.assertEqual(result["absent"], ["B"])
        self.assertNotIn("closed", result)

    def test_incomplete_or_older_batch_never_proves_absence(self):
        for candidate, ready in [(batch(2, "partial"), True), (batch(2), False),
                                 (batch(None), True), (batch(0), True),
                                 (batch(2, items=("Other",)), True)]:
            result = compare(batch(), candidate, {"A", "B"}, {"A", "C"}, ready)
            self.assertNotEqual(result["scope"], "full")
            self.assertEqual(result["absent"], [])
            self.assertEqual(result["added"], [])
