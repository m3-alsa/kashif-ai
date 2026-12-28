"""ASGI application entry point."""
import os

from django.conf import settings
from django.core.asgi import get_asgi_application

from .ingress import RequestBodyGuard, route_limit

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
http = get_asgi_application()

MULTIPART_OVERHEAD = 64 * 1024
BODY_READ_TIMEOUT = 30


def body_limit(scope):
    from evidence.vault import LIMIT as evidence_limit
    from knowledge.csv_preview import MAX_BYTES as knowledge_limit

    return route_limit(
        scope,
        default=settings.DATA_UPLOAD_MAX_MEMORY_SIZE,
        evidence=evidence_limit + MULTIPART_OVERHEAD,
        knowledge=knowledge_limit + MULTIPART_OVERHEAD,
    )


async def reject_body(send, code, status):
    from uuid import uuid4
    from access.api.views import failure
    from access.services import Denied

    error = failure(uuid4(), Denied(code, status))
    headers = [(key.lower().encode(), value.encode()) for key, value in error.items()]
    headers.append((b"connection", b"close"))
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": error.content})


async def dispatch(scope, receive, send):
    if scope["type"]=="websocket":
        from operations.live import serve
        return await serve(scope,receive,send)
    return await http(scope,receive,send)


# Django reads the complete body before routing or authentication. Keep this guard outermost.
application = RequestBodyGuard(dispatch, body_limit, reject_body,
                               read_timeout=BODY_READ_TIMEOUT)
