"""Synthetic MCP host. Exercise actual stdio framing without loading a model."""
import json
import os
from pathlib import Path
from queue import Queue
import sys
from threading import Event, Thread
import unittest
from unittest.mock import patch
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import kashif_mcp as mcp
from kashif import Problem


HOST = dict(clientInfo=dict(name="LM Studio", version="0.3.24"), protocolVersion="2025-06-18", capabilities={})
OUTCOME = "kashif://summary/outcome"
COUNTS = dict(unique=35, repeated=16, context=12, rejected=8)


class Peer:
    """A slow pending request can be cancelled independently of its HTTP response."""

    def __init__(self):
        self.requests = []
        self.mode = "active"
        self.data = COUNTS
        self.read = Event()
        self.cancel = Event()
        self.slow = False
        self.revoked = False
        self.withheld = False

    def request(self, path, body, **headers):
        assert path == "mcp/bridge" and headers == {"Content-Type": "application/json"}
        request = json.loads(body)
        assert set(request) == {"event", "host", "host_version", "protocol", "resource", "request_id"}
        assert request["host"] == "LM Studio" and request["host_version"] == "0.3.24"
        assert request["protocol"] == "2025-06-18"
        UUID(request["request_id"])
        self.requests.append(request)
        event = request["event"]
        if event == "read":
            self.read.set()
            if self.slow:
                self.cancel.wait(2)
        elif event == "cancel":
            self.cancel.set()
        elif event == "confirm" and self.revoked:
            raise PermissionError("private error message")
        return dict(mode=self.mode, resources=["outcome", "findings"], withheld=event == "read" and self.withheld,
                    data=self.data if event == "read" else None)


class MCPTests(unittest.TestCase):
    def setUp(self):
        self.peer = Peer()
        read, write = os.pipe()
        self.source = os.fdopen(read, "rb")
        self.writer = os.fdopen(write, "wb", buffering=0)
        self.results = Queue()
        self.session = Thread(target=mcp.serve, args=(self.peer, self.source, self), daemon=True)
        self.session.start()

    def tearDown(self):
        self.writer.close()
        self.session.join(3)
        self.assertFalse(self.session.is_alive())
        self.source.close()

    def write(self, data):
        self.results.put(json.loads(data))

    def flush(self):
        pass

    def send(self, method, params=None, uid=None):
        request = dict(jsonrpc="2.0", method=method, params=params or {})
        if uid is not None:
            request["id"] = uid
        self.writer.write(json.dumps(request).encode() + b"\n")

    def call(self, method, params=None, uid=1):
        self.send(method, params, uid)
        reply = self.results.get(timeout=2)
        self.assertEqual(reply["id"], uid)
        return reply

    def start(self):
        result = self.call("initialize", HOST)["result"]
        self.assertEqual(set(result["capabilities"]), {"resources"})
        self.send("notifications/initialized")
        rows = self.call("resources/list")["result"]["resources"]
        self.assertEqual([r["uri"] for r in rows], [OUTCOME, "kashif://summary/findings"])

    def test_fixed_counts_only_with_handoff(self):
        self.start()
        reply = self.call("resources/read", {"uri": OUTCOME})
        rows = reply["result"]["contents"]
        self.assertEqual(json.loads(rows[0]["text"]), COUNTS)
        listing, read, confirm = self.peer.requests
        self.assertIsNone(listing["resource"])
        self.assertEqual(read | {"event": "confirm"}, confirm)
        self.assertEqual(read["resource"], "outcome")
        self.peer.revoked = True
        denied = self.call("resources/read", {"uri": OUTCOME})
        self.assertIn("error", denied)
        self.assertNotIn("private", json.dumps(denied))
        self.assertNotIn("unique", json.dumps(denied))

    def test_host_and_resource_boundaries(self):
        for host in (dict(name="Other", version="0.3.24"), dict(name="lmstudio", version="0.3.1-beta")):
            self.assertIn("error", self.call("initialize", HOST | {"clientInfo": host}))
        self.assertIn("error", self.call("initialize", HOST | {"protocolVersion": "future"}))
        self.assertIn("error", self.call("resources/list"))
        self.start()
        for method, params in (("tools/call", {}), ("prompts/get", {}),
                               ("resources/read", {"uri": "file:///tmp/value"}),
                               ("resources/read", {"uri": OUTCOME, "scope": "other"})):
            self.assertIn("error", self.call(method, params))
        self.send("notifications/cancelled", dict(requestId=1))
        self.assertEqual(self.call("ping")["result"], {})
        self.assertEqual(len(self.peer.requests), 1)

    def test_concurrent_cancellation_suppresses_late_delivery(self):
        self.start()
        self.peer.slow = True
        self.send("resources/read", dict(uri=OUTCOME), "slow")
        self.assertTrue(self.peer.read.wait(1))
        self.assertIn("error", self.call("resources/read", dict(uri=OUTCOME)))
        self.send("notifications/cancelled", dict(requestId="slow"))
        self.assertTrue(self.peer.cancel.wait(1))
        self.assertEqual(self.call("ping")["result"], {})
        self.writer.close()
        self.session.join(2)
        _, read, cancel = self.peer.requests
        self.assertEqual(read | {"event": "cancel"}, cancel)
        self.assertTrue(self.results.empty())

    def test_probe_holds_second_read_for_deliberate_cancel(self):
        self.peer.mode = "probe"
        self.start()
        self.assertIn("result", self.call("resources/read", dict(uri=OUTCOME)))
        self.peer.read.clear()
        self.send("resources/read", dict(uri=OUTCOME), 9)
        self.assertTrue(self.peer.read.wait(1))
        self.send("notifications/cancelled", dict(requestId=9))
        self.assertTrue(self.peer.cancel.wait(1))
        self.assertEqual([r["event"] for r in self.peer.requests], ["list", "read", "confirm", "read", "cancel"])

    def test_untrusted_payloads_and_bad_frames(self):
        self.start()
        for value in (COUNTS | {"extra": "private"}, COUNTS | {"unique": True},
                      COUNTS | {"context": -1}, COUNTS | {"repeated": 1.5}):
            self.peer.data = value
            response = self.call("resources/read", dict(uri=OUTCOME))
            self.assertIn("error", response)
            self.assertNotIn("private", json.dumps(response))
        self.writer.write(b'{"jsonrpc":"2.0","id":3,"method":"ping","method":"ping"}\n')
        self.assertIn("error", self.results.get(timeout=1))
        self.writer.write(b"x" * 65537 + b"\n")
        self.assertIn("error", self.results.get(timeout=1))

    def test_no_fallback_for_missing_credentials(self):
        with patch.dict(os.environ, {"KASHIF_MCP_TOKEN": "bad"}), patch.object(mcp, "LocalAPI") as api:
            self.assertNotEqual(mcp.main(), 0)
            api.assert_not_called()


    def test_findings_marginals_and_withholding(self):
        self.start()
        self.peer.data = dict(severity=dict(critical=5, high=10, medium=15, low=5, info=0, unknown=0),
                              verdict=dict(pending=10, potential=5, confirmed=20, false_positive=0, inconclusive=0))
        params = dict(uri="kashif://summary/findings", _meta=dict(progressToken="private-token"))
        result = self.call("resources/read", params)["result"]
        self.assertEqual(json.loads(result["contents"][0]["text"]), self.peer.data)
        self.assertNotIn("private-token", json.dumps(self.peer.requests))
        self.peer.data["severity"]["critical"] = 10
        self.assertIn("error", self.call("resources/read", params))
        self.peer.withheld = True
        self.assertIn("error", self.call("resources/read", params))
        self.peer.data = None
        result = self.call("resources/read", params)["result"]
        self.assertEqual(json.loads(result["contents"][0]["text"]), {"withheld": True})

    def test_no_oversized_bridge_reply_or_duplicated_fields(self):
        with patch("kashif.HTTPConnection") as connection:
            reply = connection.return_value.getresponse.return_value
            reply.status = 200
            for raw in (b"{}" + b" " * 4095, b'{"csrf_token":"a","csrf_token":"b"}'):
                reply.read.return_value = raw
                with self.assertRaises((ValueError, Problem)):
                    mcp.LocalAPI(4180, "a"*43, timeout=3, limit=4096)
                reply.read.assert_called_with(4097)
            connection.assert_called_with("127.0.0.1", 4180, timeout=3)
