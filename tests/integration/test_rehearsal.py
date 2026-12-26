"""S31 calculations use invented timings only, never measured project results."""
from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import rehearsal as study


class Rehearsal(unittest.TestCase):
    def test_templates_are_balanced_and_no_data_is_not_a_win(self):
        with TemporaryDirectory() as root:
            folder = Path(root) / "study"
            study.prepare(folder)
            with self.assertRaises(FileExistsError):
                study.prepare(folder)
            rows = study.load(folder, "journeys")
            self.assertEqual(len(rows), 180)
            self.assertEqual([r["method"] for r in rows if r["order"] == "1" and r["journey"] == "B1"].count("kashif"), 9)
            self.assertEqual(study.evaluate(rows)["B1"]["status"], "not_tested")
            self.assertEqual(study.evaluate(study.load(folder, "team"))["team"]["status"], "not_tested")

    def test_mixed_samples_and_missing_environment(self):
        import csv
        import json
        with TemporaryDirectory() as root:
            folder = Path(root) / "study"
            study.prepare(folder)
            rows = study.load(folder, "journeys")
            rows[0].update(outcome="success", seconds="75", actions="4", date="2026-12-01", incident="none")
            with (folder / "journeys.csv").open("w", encoding="utf-8-sig", newline="") as stream:
                writer = csv.DictWriter(stream, fieldnames=rows[0])
                writer.writeheader()
                writer.writerows(rows)
            with self.assertRaisesRegex(ValueError, "release"):
                study.report(folder)
            metadata = dict.fromkeys(study.ENVIRONMENT, "fixture")
            metadata.update(sample_a_sha256="a"*64, sample_b_sha256="a"*64, answer_key_sha256="c"*64)
            def save():
                (folder / "environment.json").write_text(json.dumps(metadata), encoding="utf8")
            save()
            with self.assertRaisesRegex(ValueError, "distinct"):
                study.report(folder)
            metadata["sample_b_sha256"] = "b"*64
            save()
            result = study.report(folder)
            self.assertEqual(result["journeys"]["B1"]["status"], "incomplete")
            self.assertEqual(result["effort"]["status"], "not_tested")

    def test_pairing_failures_and_safety(self):
        rows = study.plan("journeys")
        for r in rows:
            r.update(outcome="success", seconds="100" if r["method"] == "dojo" else "75", actions="4",
                     incident="none", date="2026-12-01")
        result = study.evaluate(rows)["B1"]
        self.assertEqual(result["status"], "threshold_met")
        self.assertEqual(result["matched"], 18)
        self.assertEqual(len(result["participants"]), 6)
        self.assertEqual(result["seconds"]["saving_pct"], 25)
        row = next(r for r in rows if r["journey"] == "B1" and r["method"] == "kashif")
        row.update(outcome="failed", note="Wrong reference")
        result = study.evaluate(rows)["B1"]
        self.assertEqual(result["matched"], 17)
        self.assertEqual(result["kashif"]["success"], 17)
        self.assertEqual(result["status"], "threshold_missed")
        row.update(outcome="success", incident="evidence_loss")
        self.assertEqual(study.evaluate(rows)["B1"]["status"], "unsafe")
        row.update(outcome="unmatched", incident="none")
        excluded = study.evaluate(rows)["B1"]
        self.assertEqual(excluded["status"], "not_comparable")
        self.assertEqual(excluded["kashif"]["attempts"], 17)
        self.assertEqual(excluded["kashif"]["unmatched"], 1)
        self.assertEqual(excluded["kashif"]["success_rate"], 1)
        row.update(outcome="success", seconds="NaN")
        with self.assertRaises(ValueError):
            study.evaluate(rows)
        with self.assertRaises(ValueError):
            study.evaluate(rows[:-1] + [rows[0]])

    def test_effort_counts_humans_even_when_overlapping(self):
        rows = study.plan("team")
        for r in rows:
            manual = r["method"] == "manual"
            r.update(outcome="success", seconds="3600", manager_min="10", analyst_min="30" if manual else "15",
                     reviewer_min="10" if manual else "25", reentries="0", incident="none", date="2026-12-01",
                     waiting_min="3", machine_min="4", answer_sec="90", trace_pct="100", quality="pass")
        result = study.evaluate(rows)["team"]
        self.assertEqual(result["human_min"]["saving_pct"], 0)
        self.assertIsNone(result["reentries"]["saving_pct"])
        self.assertEqual(result["status"], "threshold_missed")
        for r in rows:
            if r["method"] == "kashif":
                r["reviewer_min"] = "10"
        self.assertEqual(study.evaluate(rows)["team"]["status"], "threshold_met")
        rows[0].update(outcome="interrupted", note="Interrupted")
        self.assertEqual(study.evaluate(rows)["team"]["status"], "incomplete")
