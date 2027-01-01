"""D08.1. Exercise identity boundaries without a running database."""
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from findings.match_rules import endpoint_key, transition


class MatchTests(unittest.TestCase):
    def test_ip_or_partial_host_never_suffices(self):
        for value in ("192.0.2.4", "same.example.test", "//office.test", "https://a:b@office.test/",
                      "https://office.test:invalid/x"):
            self.assertIsNone(endpoint_key(value))
        self.assertNotEqual(endpoint_key("https://office.test/a"),endpoint_key("https://office.test/b"))

    def test_prevent_chains_and_require_both_sides_to_be_distinct(self):
        self.assertTrue(transition("merge", 1, 2, {}, None))
        for left,right,links in [(1,1,{}),(1,2,{2:3}),(1,2,{1:3}),(1,2,{3:2})]:
            with self.assertRaises(ValueError):
                transition("merge", left, right, links, None)

    def test_undo_requires_same_pair_and_revision(self):
        change = SimpleNamespace(action="merge",left_finding_id=1,right_finding_id=2,
                                 before_values={"linked":False})
        self.assertFalse(transition("undo",1,2,{2:1},change))
        with self.assertRaises(ValueError):
            transition("undo",1,3,{2:1},change)
        with self.assertRaises(ValueError):
            transition("separate",1,2,{},None)


class ServiceEvidenceTests(unittest.TestCase):
    def test_named_service_requires_all_explicit_evidence(self):
        from findings.match_rules import service_basis
        host = {"address":"192.0.2.5","address.2":"192.0.2.8","hostname":"one.test","hostname.2":"two.test"}
        result = {"ip":"192.0.2.8","port":"443","transport":"tcp","matched-at":"https://two.test/path"}
        batch = SimpleNamespace(coverage={"items":["A"]},observed_at=5,observed_until=8)
        service = {"port":"443","protocol":"tcp","state":"open"}
        def test(data, other=batch, port=service):
            return service_basis(host,port,data,batch,other)
        self.assertEqual(test(result),"eligible")
        for patch in ({"matched-at":"https://third.test/"},{"matched-at":"https://two.test:8443/"},
                      {"ip":"192.0.2.11"},{"transport":"udp"},{"transport":""},{"port":""},
                      {"matched-at":"https://user@two.test/"},{"ip":""}):
            self.assertNotEqual(test({**result,**patch}),"eligible")
        for patch in (dict(observed_at=None),dict(observed_at=9),dict(coverage={"items":["B"]})):
            self.assertNotEqual(test(result,SimpleNamespace(**{**vars(batch),**patch})),"eligible")
        self.assertNotEqual(test(result,port=dict(service,state="closed")),"eligible")
