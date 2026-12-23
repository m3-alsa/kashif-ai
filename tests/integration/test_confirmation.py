"""D06.4 draft keys and atomic confirmation pins."""
import sys
import unittest
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from types import SimpleNamespace
from unittest.mock import patch


class Denied(Exception):
    def __init__(self, *args, **fields):
        super().__init__(*args)


# Exercise only draft parsing, without initializing the Django account registry.
with patch.dict(sys.modules, {"access.services": SimpleNamespace(Denied=Denied)}):
    from workflow.draft_input import parse


class EvidenceInputTests(unittest.TestCase):
    def test_real_receipt_preserved_and_duplicate_role_rejected(self):
        key, receipt = str(uuid4()), str(uuid4())
        row = dict(source="nmap", row_id=key, inputs=[dict(receipt_id=receipt, role="primary")])
        data = dict(name="E07", policy="wait", rows=[row], dependencies=[])
        rows, _ = parse(data)
        self.assertEqual(rows[key]["inputs"][0]["receipt_id"], receipt)
        for bad in (row["inputs"]*2, [dict(row["inputs"][0], role="other")], [{"receipt_id":"?"}]):
            with self.assertRaises(Denied):
                parse(dict(data,rows=[dict(row,inputs=bad)]))
