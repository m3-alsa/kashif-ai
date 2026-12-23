"""Pure contract tests for the standalone, offline reader entrypoint."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from evidence.reader import parse


class ReaderTests(unittest.TestCase):
    def test_xml_locations_and_sections(self):
        data = b'<nmaprun><host><status state="up"/><address addr="192.0.2.1"/><ports><port protocol="tcp" portid="80"><state state="open"/></port></ports></host><host/></nmaprun>'
        result = parse("nmap", data, {"missing_fields":"flag","sections":"hosts_services"})
        self.assertEqual(result["state"], "partial")
        self.assertEqual(result["rows"][1]["fields"]["port"], "80")
        self.assertEqual(result["rows"][1]["locator"], "/nmaprun/host[1]/ports/port[1]")
        self.assertEqual(len(parse("nmap", data, {"missing_fields":"flag","sections":"hosts"})["rows"]), 1)
        self.assertEqual(parse("nmap", data, {"missing_fields":"reject"})["rows"], [])

    def test_partial_and_strict(self):
        data = b'{"template-id":"A","matched-at":"example.test","request":"private"}\n\n{}\n'
        result = parse("nuclei", data, {"invalid_lines":"partial_review"})
        self.assertEqual(result["state"], "partial")
        self.assertEqual(result["issues"][0]["locator"], "line 3")
        self.assertNotIn("private", str(result))
        self.assertEqual(parse("nuclei", data, {"invalid_lines":"reject"})["state"], "failed")

    def test_unsafe_or_wrong_format(self):
        for data in (b'<!DOCTYPE nmaprun><nmaprun/>', b'<root/>', b'bad'):
            self.assertEqual(parse("nmap", data, {})["state"], "failed")
        self.assertEqual(parse("nuclei", b'{"matched-at":"a","template-id":"b","template-id":"d"}', {})["state"], "failed")

    def test_csv_fixture(self):
        self.assertEqual(parse("csv", b"address,status\n192.0.2.2,up\n", {})["rows"][0]["fields"]["status"], "up")
