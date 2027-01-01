"""Exercise the standalone client against a disposable loopback HTTP peer."""
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import StringIO
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import kashif


class ImportCLI(unittest.TestCase):
    def setUp(self):
        sandbox = TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name)
        self.source = self.root / "private.xml"
        self.source.write_text("<nmaprun/>")
        self.scope = dict(batch_id=str(uuid4()), grant_id=str(uuid4()), version=4, format="nmap-xml")
        self.token = "secret-for-test"
        self.requests = []
        self.responses = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(handler):
                body = handler.rfile.read(int(handler.headers.get("Content-Length", "0")))
                url = handler.path.removeprefix("/api/v1/")
                if url == "auth/csrf":
                    handler.send_response(200)
                    handler.send_header("Set-Cookie", "kashif_test_csrf=test; Secure; HttpOnly")
                    handler.end_headers()
                    handler.wfile.write(b'{"csrf_token":"test-csrf"}')
                    return
                self.requests.append((url, handler.headers, body))
                if url == "imports/scope":
                    code, data = 200, self.scope
                else:
                    reply = self.responses.pop(0)
                    if reply is None:  # Disconnect after the request has arrived.
                        return
                    code, data = reply
                    if code == 200:
                        data = dict(schema_version=1, operation_id=url.split("/")[1], receipt_id=str(uuid4()),
                                    reading_id=None, outcome=None, reason_code=None) | data
                handler.send_response(code)
                handler.end_headers()
                handler.wfile.write(json.dumps(data).encode())

            do_POST = do_GET

        server = HTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(server.shutdown)
        self.port = str(server.server_port)
        self.args = ["import", str(self.source), "--batch", self.scope["batch_id"], "--format", "nmap-xml"]

    def invoke(self, *args):
        output = StringIO()
        with patch.object(Path, "home", return_value=self.root), patch.object(sys, "stdin", StringIO(self.token + "\n")), \
                redirect_stdout(output), patch("time.sleep"):
            code = kashif.main([*args, "--token-stdin", "--port", self.port, "--json"])
        self.assertNotIn(self.token, output.getvalue())
        result = json.loads(output.getvalue())
        self.assertEqual(set(result), {"schema_version", "operation_id", "receipt_id", "reading_id",
                                       "state", "outcome", "reason_code"})
        self.assertEqual(result["schema_version"], 1)
        return code, result

    def test_lost_replies_resume_without_repeating_confirmed_steps(self):
        for step, state in enumerate(("uploaded", "copying", "reading")):
            self.requests.clear()
            self.responses = [(200, {"state": s}) for s in ("uploaded", "copying")[:step]] + [None]
            code, result = self.invoke(*self.args)
            self.assertEqual(code, 5)
            operation = result["operation_id"]
            checkpoint = (self.root / ".kashif/imports" / f"{operation}.json").read_text()
            for private in (self.token, self.source.name, self.source.read_text()):
                self.assertNotIn(private, checkpoint)
            self.requests.clear()
            self.responses = [(200, dict(state=state)), (200, dict(state="complete"))]
            code, result = self.invoke(*self.args, "--operation", operation)
            self.assertEqual((code, result["state"]), (0, "complete"))
            self.assertEqual([p for p, _, _ in self.requests],
                             ["imports/scope", f"imports/{operation}", f"imports/{operation}/advance"])
            headers = self.requests[-1][1]
            self.assertEqual(headers["Authorization"], "Bearer " + self.token)
            self.assertEqual(headers["Cookie"], "kashif_test_csrf=test")
            self.assertEqual(headers["X-CSRFToken"], "test-csrf")
            self.assertEqual(headers["Origin"], f"http://127.0.0.1:{self.port}")

    def test_unconfirmed_upload_keeps_version_and_bytes(self):
        self.responses = [None]
        _, result = self.invoke(*self.args)
        operation = result["operation_id"]
        self.scope["version"] += 1
        self.responses = [(404, {"code": "not_found"}), (409, {"code": "version_conflict"})]
        code, result = self.invoke(*self.args, "--operation", operation)
        self.assertEqual((code, result["reason_code"]), (2, "version_conflict"))
        path, headers, body = self.requests[-1]
        self.assertEqual(path, f"imports/{operation}/upload")
        self.assertEqual(headers["X-Expected-Version"], "4")
        self.assertEqual(headers["X-Duplicate-Policy"], "ask")
        self.assertIn(self.source.read_bytes(), body)
        self.source.write_text("<nmaprun>changed</nmaprun>")
        code, result = self.invoke(*self.args, "--operation", operation)
        self.assertEqual((code, result["reason_code"]), (2, "key_conflict"))

    def test_status_codes_and_minimal_response(self):
        for status, data, expected in ((200, dict(state="partial", extra="secret-for-test"), 3),
                                       (403, dict(code="forbidden"), 4), (409, dict(code="pending"), 5),
                                       (503, dict(code="unavailable"), 5), (200, dict(state="failed"), 2)):
            self.responses = [(status, data)]
            code, _ = self.invoke("status", "--operation", str(uuid4()))
            self.assertEqual(code, expected)
            self.assertFalse(self.requests[-1][2])

    def test_duplicate_requires_choice_and_pending_is_bounded(self):
        self.responses = [(409, dict(code="duplicate_receipt"))]
        code, result = self.invoke(*self.args)
        self.assertEqual((code, result["reason_code"]), (2, "duplicate_receipt"))
        self.responses = [(404, dict(code="not_found")), (409, dict(code="pending"))]
        code, _ = self.invoke(*self.args, "--operation", result["operation_id"], "--duplicate", "reuse", "--wait", "0")
        self.assertEqual(code, 5)
        self.assertEqual(self.requests[-1][1]["X-Duplicate-Policy"], "reuse")

    def test_urls_directories_and_special_files_never_reach_server(self):
        paths = ["https://example.invalid/test.xml", "//host/share/example.xml", str(self.root)]
        if hasattr(os, "mkfifo"):
            fifo = self.root / "fifo.xml"
            os.mkfifo(fifo)
            paths.append(str(fifo))
        for path in paths:
            code, _ = self.invoke("import", path, *self.args[2:])
            self.assertEqual(code, 2)
        self.assertFalse(self.requests)

    def test_jsonl_and_optional_os_keyring(self):
        fmt = self.scope["format"] = "nuclei-jsonl"
        source = self.source.with_suffix(".jsonl")
        source.write_text('{"context":"test"}')
        counts = dict(unique=1, repeated=1, context=0, rejected=0)
        self.responses = [(200, dict(state="complete", outcome=counts))]
        with patch.object(kashif, "credential") as vault:
            code, result = self.invoke("import", str(source), "--batch", self.scope["batch_id"],
                                       "--format", fmt, "--remember")
            self.assertEqual((code, result["outcome"]), (0, counts))
            self.assertEqual(vault.call_args.args[1:], ("save", self.token))
            self.assertEqual(self.requests[-1][1]["X-Import-Format"], fmt)
        backend = Mock()
        with patch.object(sys, "platform", "linux"), patch.dict(sys.modules, {
            "keyring.backends.SecretService": Mock(Keyring=Mock(return_value=backend)),
        }):
            backend.get_password.return_value = self.token
            self.assertEqual(kashif.credential(Mock(port=4180), "load"), self.token)
            backend.get_password.assert_called_once_with("Kashif CLI", "127.0.0.1:4180")
            backend.get_password.side_effect = RuntimeError(self.token)
            with self.assertRaises(kashif.Problem) as error:
                kashif.credential(Mock(port=4180), "load")
            self.assertEqual(error.exception.code, "keyring_unavailable")

    def test_redirect_not_followed_and_scope_mismatch_refuses_upload(self):
        self.responses = [(302, {})]
        self.assertEqual(self.invoke("status", "--operation", str(uuid4()))[0], 2)
        self.scope["batch_id"] = str(uuid4())
        self.assertEqual(self.invoke(*self.args)[0], 4)
        self.assertEqual(len(self.requests), 2)
        self.assertFalse(any(body for _, _, body in self.requests))
