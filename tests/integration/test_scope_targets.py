"""Pure authorization checks. No sockets, database or external tools."""
import sys
import unittest
from dataclasses import FrozenInstanceError
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from access.scope_targets import ScopeTarget


class ScopeTargetTests(unittest.TestCase):
    def parse(self, address, ports=None, limit="Office", exclusions=()):
        return ScopeTarget.parse(
            dict(limit=limit, address=address, ports=[443] if ports is None else ports),
            {limit}, exclusions)

    def test_disallowed_addresses_and_ranges(self):
        for address in (
            "127.0.0.1", "127.99.1.0/24", "169.254.1.2", "169.254.0.0/24",
            "224.0.0.1", "239.255.255.0/24", "0.0.0.0", "0.0.0.0/24",
            "192.0.2.0/23", "192.0.2.1/24", "192.0.2.65/26", "192.0.2.1/0",
            "::", "::/120", "::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1",
            "::ffff:0.0.0.0", "::ffff:169.254.88.0/120", "::ffff:224.0.0.1",
            "2001:db8::/119", "2001:db8::1/120", "2001:db8::1%eth0",
            "localhost", "192.0.2.1:443", "192.0.2.0/0.0.0.255", "", 123,
        ):
            with self.subTest(address=address), self.assertRaises(ValueError):
                self.parse(address)

    def test_valid_boundaries_and_immutable_ports(self):
        for address in ("192.0.2.0/24", "192.0.2.1", "192.0.2.64/26",
                        "2001:db8::/120", "2001:db8::1"):
            ports = [1, 65535]
            target = self.parse(address, ports)
            ports.clear()
            self.assertEqual(target.ports, (1, 65535))
            self.assertEqual(target.address, address)
            with self.assertRaises(FrozenInstanceError):
                target.address = "192.0.2.2"

    def test_strict_ports_and_shape(self):
        for ports in ([], [0], [-1], [65536], [True], [1.0], ["80"], "443", [80, 80]):
            with self.subTest(ports=ports), self.assertRaises(ValueError):
                self.parse("192.0.2.1", ports)
        for data in (None, {}, dict(limit="Other", address="192.0.2.1", ports=[80]),
                     dict(limit="Office", address="192.0.2.1", ports=[80], extra=True)):
            with self.assertRaises(ValueError):
                ScopeTarget.parse(data, {"Office"}, [])

    def test_numeric_limits_and_exclusions(self):
        self.parse("192.0.2.128/25", limit="192.0.2.0/24", exclusions=["192.0.2.1"])
        with self.assertRaises(ValueError):
            self.parse("192.0.2.0/24", limit="192.0.2.0/25")
        with self.assertRaises(ValueError):
            self.parse("192.0.2.7", limit="192.0.2.1/24")
        with self.assertRaises(ValueError):
            self.parse("::ffff:192.0.2.7", exclusions=["192.0.2.0/24"])
        with self.assertRaises(ValueError):
            self.parse("192.0.2.0/24", exclusions=["Finance", "192.0.2.17"])
        with self.assertRaises(ValueError):
            self.parse("192.0.2.1", exclusions=["192.0.2.0/25"])
