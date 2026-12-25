"""Serve a built client and Django on one ephemeral loopback port for a browser test."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from threading import Thread
import socket
import uvicorn

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/server"))
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
from config.asgi import application
from django.conf import settings
from django.db import connection
from django.test import override_settings
from access.services import bootstrap


def main():
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(),current_user")
        if cursor.fetchone() != ("kashif_test","kashif_test_runtime") or settings.ENVIRONMENT != "test":
            raise RuntimeError("Browser probe requires the disposable test project")
    from django.http import FileResponse
    from django.urls import re_path
    from django.views.static import serve
    from config.urls import urlpatterns as api_routes
    dist = ROOT / "apps/web/dist"
    if not (dist / "index.html").is_file():
        raise RuntimeError("Build the client first")
    # Only test fixtures import this URL configuration.
    global urlpatterns
    urlpatterns = [*api_routes,
        re_path(r"^(?P<path>assets/.+|logo.png|mark.png|favicon.ico)$",serve,{"document_root":dist}),
        re_path(r"^.*$", lambda request: FileResponse((dist/"index.html").open("rb")))]
    if sys.argv[1:] == ["handoff"]:
        from handoff_probe import prepare
        payload = json.dumps(prepare())
        script = "tests/browser/handoff.cjs"
    else:
        secret = secrets.token_urlsafe()
        bootstrap("ui-owner","Test Manager",secret)
        from access.models import Account
        from operations.models import Alert, Notification
        Notification.objects.create(recipient=Account.objects.get(login="ui-owner"),
            alert=Alert.objects.get(cause_key="test.broker"),event_key="test.broker:1",kind="broker_unavailable")
        analyst_secret = secrets.token_urlsafe()
        reviewer_secret = secrets.token_urlsafe()
        for role in ("analyst", "reviewer"):
            user = Account.objects.create_user("case-"+role, "Case "+role, role,
                                               analyst_secret if role=="analyst" else reviewer_secret)
            user.must_change_password = False
            user.version += 1
            user.save(update_fields=["must_change_password", "version"])
        payload = "\n".join([secret, analyst_secret, reviewer_secret])
        script = "tests/browser/access.cjs"
    with override_settings(ROOT_URLCONF=__name__), socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        sock.listen()
        http = uvicorn.Server(uvicorn.Config(application, lifespan="off", proxy_headers=False,
                                            ws="websockets-sansio",access_log=False,log_level="error",
                                            timeout_graceful_shutdown=5))
        thread = Thread(target=http.run,kwargs={"sockets":[sock]},daemon=True)
        thread.start()
        try:
            env = {k:v for k,v in os.environ.items() if not k.startswith(("KASHIF_","DJANGO_"))}
            env.update(WEB_ORIGIN=f"http://127.0.0.1:{sock.getsockname()[1]}", KASHIF_TEST_UI="1")
            subprocess.run(["node",script],env=env,input=payload,
                           text=True,check=True,cwd=ROOT,timeout=900)
        finally:
            http.should_exit=True
            # A pending test socket must not prevent reporting the original browser failure.
            thread.join(timeout=10)
            if thread.is_alive():
                raise RuntimeError("Test HTTP server did not shut down")


if __name__ == "__main__":
    main()
