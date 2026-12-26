"""Offline contracts for asset evidence and KEV enrichment."""
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'apps/server'))

from evidence.reader import parse
from knowledge.csv_preview import inspect_csv


class CsvImports(unittest.TestCase):
    def test_inventory(self):
        data = b"\xef\xbb\xbf Status ; Address \r\n\r\nUP;192.0.2.10\r\n"
        result = parse("csv", data, {"delimiter": "auto"})
        self.assertEqual(result["state"], "complete")
        self.assertEqual(result["rows"][0]["fields"], {"address": "192.0.2.10", "status": "up"})
        self.assertEqual(result["rows"][0]["locator"], "record 3")
        for invalid in (b"address,address\na,b", b"address,status\n192.0.2.10,bad",
                        b"address,status\n=cmd,up", b"address,status\n192.0.2.10,down\nbad",
                        b"cveID,status\nCVE-2024-3333,up"):
            self.assertEqual(parse("csv", invalid, {})["state"], "failed")

    def test_kev(self):
        data = b'\xef\xbb\xbfCVEID;notes\r\n\r\ncve-2024-1234;"a,b; c"\r\n'
        self.assertEqual(inspect_csv(data), [(3, "CVE-2024-1234", {"cveID":"CVE-2024-1234","notes":"a,b; c"}, None)])
        for invalid in (b"cveID;CVEID\nx;y", b"address,status\na,b", b"cveID,notes\nx;y"):
            with self.assertRaises(ValueError):
                inspect_csv(invalid)


if __name__ == "__main__":
    unittest.main()
