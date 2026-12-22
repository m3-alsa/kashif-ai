"""Contract tests for untrusted broker messages, independent of the database."""
import json
import sys
import unittest
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from workflow.envelope import decode


class EnvelopeTests(unittest.TestCase):
    def setUp(self):
        self.job = uuid4()
        self.message = uuid4()
        self.body = {"version": 1, "job": str(self.job)}

    def test_reference_only(self):
        self.assertEqual(decode(json.dumps(self.body).encode(), str(self.message)),
                         (self.job, self.message))

    def test_invalid_references_are_rejected(self):
        for changes in ({"version": 2}, {"version": True}, {"job": None}, {"job": "unknown"},
                        {"payload": "unexpected"}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                decode(json.dumps({**self.body, **changes}).encode(), str(self.message))
        for message in (None, "", "not-an-id"):
            with self.subTest(message=message), self.assertRaises(ValueError):
                decode(json.dumps(self.body).encode(), message)
        for body in (b"[]", b"null", b"x" * 300, b'{"version":1,"version":2}', b"\xff"):
            with self.subTest(body=body[:20]), self.assertRaises(ValueError):
                decode(body, str(self.message))
