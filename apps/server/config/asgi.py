"""ASGI application entry point."""
import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
http = get_asgi_application()


async def application(scope, receive, send):
    if scope["type"]=="websocket":
        from operations.live import serve
        return await serve(scope,receive,send)
    # Reject unbounded deposits before Django spools the multipart body to disk.
    if scope["method"] == "POST" and scope["path"].startswith("/api/v1/batches/"):
        from uuid import uuid4
        from access.api.views import failure
        from access.services import Denied
        from evidence.vault import LIMIT
        length = dict(scope["headers"]).get(b"content-length", b"")
        if not length.isdigit() or len(length) > 10 or int(length) > LIMIT + 65536:
            error = failure(uuid4(), Denied("too_large", 413))
            await send({"type": "http.response.start", "status": 413,
                        "headers": [(k.lower().encode(), v.encode()) for k,v in error.items()]})
            await send({"type": "http.response.body", "body": error.content})
            return
    return await http(scope,receive,send)
