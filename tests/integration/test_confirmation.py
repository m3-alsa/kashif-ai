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
        self.fields = fields


# Exercise only draft parsing, without initializing the Django account registry.
with patch.dict(sys.modules, {"access.services": SimpleNamespace(Denied=Denied)}):
    from workflow.draft_input import parse, is_training


class EvidenceInputTests(unittest.TestCase):
    def test_training_drafts_and_launched_samples_have_the_same_label(self):
        self.assertTrue(is_training({"sample": {}}))
        summary = {"draft_rows": {"a": {"inputs": []}, "b": {"inputs": [
            {"receipt_id": "00000000-0000-4000-8000-000000000002"}]}}}
        self.assertTrue(is_training(summary))
        summary["draft_rows"]["b"]["inputs"][0]["receipt_id"] = str(uuid4())
        self.assertFalse(is_training(summary))

    def test_mixed_training_and_receipt_rejected_at_conflicting_row(self):
        sample = "00000000-0000-4000-8000-000000000001"
        def row(receipt):
            return dict(source="nmap", row_id=str(uuid4()), inputs=[dict(receipt_id=receipt, role="primary")])

        for first, last in ((sample, str(uuid4())), (str(uuid4()), sample)):
            rows = [row(first), dict(row_id=str(uuid4())), row(last)]
            with self.assertRaises(Denied) as error:
                parse(dict(name="Mixed", policy="wait", rows=rows, dependencies=[]))
            self.assertEqual(error.exception.fields["field"], "rows/2/inputs")
            self.assertEqual(error.exception.fields["issue"], "mixed_inputs")

    def test_real_receipt_preserved_and_duplicate_role_rejected(self):
        key, receipt = str(uuid4()), str(uuid4())
        row = dict(source="nmap", row_id=key, inputs=[dict(receipt_id=receipt, role="primary")])
        data = dict(name="E07", policy="wait", rows=[row], dependencies=[])
        rows, _ = parse(data)
        self.assertEqual(rows[key]["inputs"][0]["receipt_id"], receipt)
        for bad in (row["inputs"]*2, [dict(row["inputs"][0], role="other")], [{"receipt_id":"?"}]):
            with self.assertRaises(Denied):
                parse(dict(data,rows=[dict(row,inputs=bad)]))
