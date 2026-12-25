"""Loopback-only local ASGI entrypoint. Both transports share Django's database and session."""
import os

import uvicorn

if __name__ == "__main__":
    port = 8012 if os.environ.get("KASHIF_ENV") == "demo" else 8011
    uvicorn.run("config.asgi:application",host="127.0.0.1",port=port,lifespan="off",
                proxy_headers=False,ws="websockets-sansio",ws_max_size=2048,ws_max_queue=16,
                access_log=False)
