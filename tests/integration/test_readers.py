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

    def test_large_inventory_is_complete_and_limits_stay_source_specific(self):
        from evidence.isolation import checked

        ports = b''.join(
            f'<port protocol="tcp" portid="{i}"><state state="open"/></port>'.encode()
            for i in range(1, 10))
        host = b'<host><status state="up"/><address addr="example.test"/><ports>'+ports+b'</ports></host>'
        def inventory(size, sections="hosts_services"):
            return parse("nmap", b"<nmaprun>"+host*size+b"</nmaprun>", {"sections":sections})

        fleet = inventory(600)
        self.assertEqual(fleet["state"], "complete")
        self.assertEqual(len(fleet["rows"]), 6000)
        self.assertEqual(fleet["rows"][-1]["locator"], "/nmaprun/host[600]/ports/port[9]")
        self.assertEqual(len(inventory(600,"hosts")["rows"]), 600)
        self.assertIs(checked(fleet, "nmap"), fleet)
        with self.assertRaises(ValueError):
            checked(fleet, "nuclei")
        boundary = inventory(1000)
        self.assertEqual(len(checked(boundary, "nmap")["rows"]), 10000)
        blocked = inventory(1001)
        self.assertEqual(blocked["state"], "failed")
        self.assertFalse(blocked["rows"])
        self.assertEqual(blocked["issues"], [{"code":"row_limit","locator":"/nmaprun/host[1001]"}])
        line = b'{"template-id":"demo","matched-at":"example.test"}\n'
        self.assertEqual(parse("nuclei", line*5001, {})["issues"][0]["code"], "row_limit")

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
