"""Loopback or Compose-internal local ASGI entrypoint. Both transports share Django's database and session."""
import os

import uvicorn

HTTP_LIMITS = dict(http="h11", limit_concurrency=96, backlog=32,
                   timeout_keep_alive=5, h11_max_incomplete_event_size=16384)

if __name__ == "__main__":
    port = 8012 if os.environ.get("KASHIF_ENV") == "demo" else 8011
    uvicorn.run("config.asgi:application",host="0.0.0.0" if os.getenv("KASHIF_ENV") == "desktop" else "127.0.0.1",port=port,lifespan="off",
                proxy_headers=False,ws="websockets-sansio",ws_max_size=2048,ws_max_queue=16,
                access_log=False,**HTTP_LIMITS)
