"""Validate the exact archive contents against the platform readers."""
from collections import Counter
from hashlib import sha256
import io
from pathlib import Path
import sys
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT/"scripts"),str(ROOT/"apps/server")]
from demo_inputs import archive
from evidence.reader import parse
from evidence.vault import classify
from knowledge.csv_preview import inspect_csv,compare_rows


class DemoInputs(unittest.TestCase):
    def test_reader_kit(self):
        from reader_kit import contents
        files = contents()
        import json
        self.assertEqual(len(files["inputs/services.jsonl"].splitlines()),3)
        self.assertIn(b'portid="8443"',files["inputs/services.xml"])
        for source, suffix in (("nmap", ".xml"), ("nuclei", ".jsonl")):
            profile = json.loads(files[f"profiles/{source}.json"])
            options = {item["key"]: item["value"] for item in profile["defaults"]}
            samples = [data for path,data in files.items() if path.endswith(suffix)]
            self.assertGreaterEqual(len(samples), 2)
            for raw in samples:
                result = parse(source, raw, options)
                self.assertEqual(result["state"], "complete")
                self.assertTrue(result["rows"])

    def test_repair_receipts(self):
        with ZipFile(io.BytesIO(archive())) as kit:
            for name in ("partial-repair.jsonl","repair.jsonl","risk-approval.jsonl"):
                record = kit.read("followup/"+name)
                self.assertIn(b"DEMO ONLY",record)
                classify(name,record)

    def test_upload_ready(self):
        blob = archive()
        self.assertEqual(blob,archive())
        with ZipFile(io.BytesIO(blob)) as kit:
            checks = kit.read("SHA256SUMS.txt").decode().splitlines()
            self.assertEqual(len(kit.namelist()),len(checks)+1)
            for line in checks:
                value,name = line.split("  ")
                self.assertEqual(value,sha256(kit.read(name)).hexdigest())
            data = lambda name: kit.read("analyst/"+name)
            self.assertEqual(len(parse("nuclei",data("review.jsonl"),{})["rows"]),6)
            self.assertEqual(parse("nuclei",data("partial.jsonl"),{"invalid_lines":"partial_review"})["state"],"partial")
            self.assertEqual(parse("nuclei",data("partial.jsonl"),{"invalid_lines":"reject"})["state"],"failed")
            self.assertEqual(parse("nmap",data("inventory.xml"),{"sections":"hosts_services"})["state"],"complete")
            before = {key:row for _,key,row,_ in inspect_csv(kit.read("manager/01-baseline.csv"))}
            rows = compare_rows(inspect_csv(kit.read("manager/02-changes.csv")),before)
            self.assertEqual(Counter(r["disposition"] for r in rows),dict(add=60,update=20,duplicate=15,reject=5))
            with self.assertRaises(ValueError):
                inspect_csv(kit.read("manager/03-rejected.csv"))
