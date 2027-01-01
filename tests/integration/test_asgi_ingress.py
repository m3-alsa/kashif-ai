"""Transport admission checks that do not initialize Django or a database."""
import asyncio
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from config.ingress import RequestBodyGuard, route_limit


def scope(path="/api/v1/auth/login", headers=()):
    return {"type": "http", "method": "POST", "path": path, "headers": list(headers)}


class IngressTests(unittest.IsolatedAsyncioTestCase):
    def test_rejected_requests_use_published_error_codes(self):
        import json
        spec = json.loads((Path(__file__).resolve().parents[2]/"docs/api/openapi.json").read_text("utf8"))
        codes = spec["components"]["schemas"]["Problem"]["properties"]["code"]["enum"]
        self.assertTrue({"request_timeout","storage_limit","too_large"} <= set(codes))
        for path in spec["paths"].values():
            for route in path.values():
                if isinstance(route, dict) and "responses" in route:
                    self.assertTrue({"408","413"} <= route["responses"].keys())

    async def invoke(self, *, headers=(), messages=(), limit=3, timeout=30, stall=False):
        downstream, received, sent = [], [], []
        pending = iter(messages)

        async def receive():
            if stall:
                await asyncio.Event().wait()
            return next(pending)

        async def application(request_scope, guarded_receive, send):
            downstream.append(request_scope["path"])
            while True:
                message = await guarded_receive()
                received.append(message.get("body", b""))
                if not message.get("more_body", False):
                    break
            await send({"type": "http.response.start", "status": 204, "headers": []})
            await send({"type": "http.response.body", "body": b""})

        async def reject(send, code, status):
            await send({"type": "http.response.start", "status": status,
                        "headers": [(b"x-error", code.encode())]})
            await send({"type": "http.response.body", "body": b""})

        async def send(message):
            sent.append(message)

        guard = RequestBodyGuard(application, lambda request_scope: limit, reject,
                                 read_timeout=timeout)
        await guard(scope(headers=headers), receive, send)
        return downstream, received, sent

    async def test_declared_oversize_is_not_delegated(self):
        for headers in (
            [(b"content-length", b"4")],
            [(b"content-length", b"1"), (b"content-length", b"1")],
            [(b"content-length", b"+1")],
        ):
            with self.subTest(headers=headers):
                downstream, received, sent = await self.invoke(headers=headers)
                self.assertEqual(downstream, [])
                self.assertEqual(received, [])
                self.assertEqual(sent[0]["status"], 413)

    async def test_streamed_oversize_counts_actual_bytes(self):
        messages = (
            {"type": "http.request", "body": b"ab", "more_body": True},
            {"type": "http.request", "body": b"cd", "more_body": False},
        )
        for headers in ((), ((b"content-length", b"1"),)):
            with self.subTest(headers=headers):
                downstream, received, sent = await self.invoke(headers=headers, messages=messages)
                self.assertEqual(downstream, ["/api/v1/auth/login"])
                self.assertEqual(received, [b"ab"])
                self.assertEqual(sent[0]["status"], 413)

    async def test_legitimate_chunks_are_preserved(self):
        messages = (
            {"type": "http.request", "body": b"a", "more_body": True},
            {"type": "http.request", "body": b"b", "more_body": False},
        )
        for headers in ((), ((b"content-length", b"2"),)):
            with self.subTest(headers=headers):
                downstream, received, sent = await self.invoke(headers=headers, messages=messages)
                self.assertEqual(downstream, ["/api/v1/auth/login"])
                self.assertEqual(received, [b"a", b"b"])
                self.assertEqual(sent[0]["status"], 204)

    async def test_body_read_deadline_rejects_stalled_input(self):
        downstream, received, sent = await self.invoke(timeout=0.001, stall=True)
        self.assertEqual(downstream, ["/api/v1/auth/login"])
        self.assertEqual(received, [])
        self.assertEqual(sent[0]["status"], 408)

    async def test_websocket_scope_bypasses_http_guard(self):
        delegated = []

        async def application(request_scope, receive, send):
            delegated.append(request_scope["type"])

        async def reject(send, code, status):
            self.fail(f"WebSocket rejected as {code} ({status})")

        guard = RequestBodyGuard(application, lambda request_scope: self.fail("limit consulted"),
                                 reject, read_timeout=30)
        await guard({"type": "websocket"}, None, None)
        self.assertEqual(delegated, ["websocket"])

    def test_only_upload_routes_receive_larger_budgets(self):
        limits = dict(default=64, evidence=16448, knowledge=8256)
        evidence = "/api/v1/batches/00000000-0000-4000-8000-000000000001/receipts"
        self.assertEqual(route_limit(scope(evidence), **limits), limits["evidence"])
        cli = evidence.replace("batches", "imports").replace("receipts", "upload")
        self.assertEqual(route_limit(scope(cli), **limits), limits["evidence"])
        self.assertEqual(route_limit(scope(cli.replace("upload", "advance")), **limits), limits["default"])
        self.assertEqual(route_limit(scope("/api/v1/knowledge/previews"), **limits), limits["knowledge"])
        read_scope = scope(evidence)
        read_scope["method"] = "GET"
        self.assertEqual(route_limit(read_scope, **limits), limits["default"])
        for path in ("/api/v1/auth/login", "/api/v1/batches/not-a-uuid/receipts",
                     "/api/v1/batches/00000000-0000-4000-8000-000000000001/comparisons", "/missing"):
            with self.subTest(path=path):
                self.assertEqual(route_limit(scope(path), **limits), limits["default"])
