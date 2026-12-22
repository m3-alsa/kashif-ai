"""ASGI application entry point."""
import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
http = get_asgi_application()


async def application(scope, receive, send):
    if scope["type"]=="websocket":
        from operations.live import serve
        return await serve(scope,receive,send)
    return await http(scope,receive,send)
