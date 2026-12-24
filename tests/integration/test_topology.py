"""Offline asset provenance and identity regression tests."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from evidence.reader import parse


class TopologyTests(unittest.TestCase):
    def test_versioned_service_has_distinct_field_locators(self):
        data = (b'<nmaprun><host><status state="up"/><address addr="192.0.2.8"/><ports>'
                b'<port protocol="tcp" portid="53"><state state="open"/>'
                b'<service product="Example" version="1.2"/></port></ports></host></nmaprun>')
        service = parse("nmap", data, {"sections":"hosts_services"})["rows"][1]
        self.assertEqual(service["fields"].get("release"), "1.2")
        self.assertTrue(service["paths"]["release"].endswith("/service/@version"))
        self.assertTrue(service["paths"]["product"].endswith("/service/@product"))
        self.assertNotIn("service", service["fields"])

    def test_service_key_requires_explicit_transport_and_port(self):
        from findings.projection_v1 import service_key
        fields = dict(address="test", state="open", port="53")
        self.assertIsNone(service_key(fields))
        self.assertIsNone(service_key(dict(fields, protocol="tcp", port="65536")))
        self.assertIsNone(service_key(dict(fields, protocol="tcp", state="closed")))
        self.assertNotEqual(service_key(dict(fields, protocol="TCP")), service_key(dict(fields, protocol="udp")))

    def test_walkthrough_fixture_has_three_hosts_and_three_open_services(self):
        from findings.projection_v1 import service_key
        data = (Path(__file__).parents[1]/"fixtures/d07-1-inventory.xml").read_bytes()
        result = parse("nmap", data, {"sections":"hosts_services"})
        self.assertEqual(result["state"], "complete")
        self.assertEqual(sum(row["kind"]=="host" for row in result["rows"]), 3)
        ports = [service_key(row["fields"]) for row in result["rows"] if row["kind"]=="service"]
        self.assertEqual(sum(bool(port) for port in ports), 3)
        self.assertIn(("udp",53,"192.0.2.11"), ports)

    def test_endpoint_labels_exclude_url_secrets(self):
        from findings.projection_v1 import endpoint_label
        self.assertEqual(endpoint_label("https://name:pass@Example.test/path?token=hidden"), "example.test")
        self.assertIsNone(endpoint_label("https://[broken"))
