"""Bound HTTP ingress before Django can spool request bodies."""
import asyncio
import re


_IMPORT_UPLOAD = re.compile(
    r"/api/v1/imports/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/upload"
)
_EVIDENCE_UPLOAD = re.compile(
    r"\A/api/v1/batches/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-"
    r"[0-9a-f]{4}-[0-9a-f]{12}/receipts\Z"
)


class _BodyTooLarge(Exception):
    pass


class _BodyTimedOut(Exception):
    pass


def route_limit(scope, *, default, evidence, knowledge):
    """Grant larger budgets only to the multipart upload routes."""
    if scope.get("method") != "POST":
        return default
    path = scope.get("path", "")
    if _EVIDENCE_UPLOAD.fullmatch(path) or _IMPORT_UPLOAD.fullmatch(path):
        return evidence
    if path == "/api/v1/knowledge/previews":
        return knowledge
    return default


def _declared_length(headers):
    values = [value for name, value in headers if name.lower() == b"content-length"]
    if not values:
        return None
    if len(values) != 1 or len(values[0]) > 10 or not values[0].isdigit():
        raise _BodyTooLarge
    return int(values[0])


class RequestBodyGuard:
    """Limit declared and streamed bytes before the wrapped application handles them."""

    def __init__(self, application, limit, reject, *, read_timeout):
        self.application = application
        self.limit = limit
        self.reject = reject
        self.read_timeout = read_timeout

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.application(scope, receive, send)

        limit = self.limit(scope)
        try:
            declared = _declared_length(scope.get("headers", ()))
        except _BodyTooLarge:
            return await self.reject(send, "too_large", 413)
        if declared is not None and declared > limit:
            return await self.reject(send, "too_large", 413)

        loop = asyncio.get_running_loop()
        deadline = loop.time() + self.read_timeout
        received = 0
        response_started = False

        async def limited_receive():
            nonlocal received
            remaining = deadline - loop.time()
            if remaining <= 0:
                raise _BodyTimedOut
            try:
                message = await asyncio.wait_for(receive(), timeout=remaining)
            except TimeoutError:
                raise _BodyTimedOut from None
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _BodyTooLarge
            return message

        async def tracked_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            return await self.application(scope, limited_receive, tracked_send)
        except _BodyTooLarge:
            if response_started:
                raise
            return await self.reject(send, "too_large", 413)
        except _BodyTimedOut:
            if response_started:
                raise
            return await self.reject(send, "request_timeout", 408)
