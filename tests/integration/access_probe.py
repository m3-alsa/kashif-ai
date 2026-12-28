"""Exercise the HTTP boundary with CSRF enforced and the real restricted database role."""
import os
from pathlib import Path
import secrets
import sys
from unittest.mock import patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/server"))
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
import django

django.setup()
from django.conf import settings
from django.db import connection
from django.test import Client
from access.models import Account
from operations.models import AuditEvent


def check(value, message):
    if not value:
        raise AssertionError(message)


def client():
    return Client(enforce_csrf_checks=True, HTTP_HOST="127.0.0.1", HTTP_ORIGIN="https://127.0.0.1")


def api(c, route, data=None, expected=200, *, period=None, version=None, key=None, method=None):
    headers = {}
    if period:
        headers["X-Period-ID"] = period
    if version is not None:
        headers["X-Expected-Version"] = str(version)
    if key:
        headers["Idempotency-Key"] = str(key)
    if data is not None:
        headers["X-CSRFToken"] = api(c, "auth/csrf")["csrf_token"]
    response = getattr(c, method or ("get" if data is None else "post"))(
        "/api/v1/" + route, data=data, secure=True, headers=headers, content_type="application/json")
    check(response.status_code == expected, f"{route}: expected {expected}, received {response.status_code}")
    check("no-store" in response["Cache-Control"], "cacheable response")
    body = response.json()
    if expected >= 400:
        check(body["correlation_id"] == response["X-Correlation-ID"], "uncorrelated failure")
    return body


def main():
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(),current_user")
        check(cursor.fetchone() == ("kashif_test","kashif_test_runtime"), "unsafe target")
    a, b = client(), client()
    api(a, "auth/csrf")
    name = settings.SESSION_COOKIE_NAME
    check(name == "kashif_test_session" and settings.CSRF_COOKIE_NAME == "kashif_test_csrf",
          "shared cookie names")
    a.cookies["sessionid"] = "foreign"
    a.cookies["csrftoken"] = "foreign"
    from access.services import bootstrap
    from django.core.exceptions import ValidationError
    initial, changed = secrets.token_urlsafe(), secrets.token_urlsafe()
    admin = bootstrap("Owner", "Owner", initial)
    try:
        bootstrap("Other", "Second", initial)
    except ValidationError:
        pass
    else:
        raise AssertionError("bootstrap reopened")
    credentials = {"login":"Owner", "password":initial}
    check(a.post("/api/v1/auth/login", credentials, content_type="application/json", secure=True).status_code == 403,
          "CSRF not enforced")
    # Login throttling is identity-specific because every browser reaches the local
    # service through the same loopback address. Keep targeted guessing bounded
    # without allowing attempts against other names to consume the owner's quota.
    with patch("access.services.make_password", return_value="unused"):
        targeted = {"login":" Targeted-Noise ", "password":initial}
        for _ in range(10):
            api(b, "auth/login", targeted, 403)
        limited = api(b, "auth/login", {**targeted, "login":"targeted-noise"}, 429)
        check(limited["code"] == "rate_limited", "normalized login escaped throttling")
        for attempt in range(60):
            api(b, "auth/login", {"login":f"noise-{attempt}", "password":initial}, 403)
    first = api(a, "auth/login", credentials)
    check(first["user"]["version"] == 2 and first["user"]["must_change_password"], "first login")
    api(a, "accounts", expected=403)
    period = first["period_id"]
    api(a, "auth/password", {"current":"wrong","replacement":changed},403,period=period,version=2)
    previous = a.cookies[name].value
    api(a, "auth/password", {"current":initial,"replacement":changed},period=period,version=2)
    api(a, "auth/session", expected=403)
    credentials["password"] = changed
    old = api(a, "auth/login", credentials)
    # A delayed polling response carrying a deleted key cannot clear a newer login.
    late = client()
    late.cookies[name] = previous
    stale = late.get("/api/v1/auth/session", secure=True)
    check(stale.status_code == 403 and name not in stale.cookies, "late check expired a newer login")
    check("Cookie" in stale["Vary"], "session variation lost")
    check(a.cookies["sessionid"].value == "foreign", "unrelated cookie changed")
    api(b, "auth/login", {**credentials,"password":"wrong"},403)
    check(api(a,"auth/session")==old, "failed login evicted current session")
    active = api(b,"auth/login",credentials)
    api(a,"auth/session",expected=403)
    check(active["period_id"] != old["period_id"], "period reuse")
    admin.refresh_from_db()
    check(admin.last_login and admin.version == 5, "login version mismatch")
    period = active["period_id"]
    api(b,"auth/logout",{},403,period=old["period_id"])
    spec = api(b,"schema")
    check(spec["openapi"].startswith("3.") and spec["paths"]["/accounts"]["post"]["x-mounted"], "contract")
    training = api(b, "training/results?exercise=deduplicate")
    check(len(training["items"]) == 48 and len(training["records"]) == 60, "exact consolidation")
    api(b, "training/results?exercise=unknown", expected=400)
    temp = secrets.token_urlsafe()
    body = dict(login="Case",display_name="Case analyst",role="analyst",temporary_password=temp,
                phone="+1 202 555 0101",email="case@example.test",digital_address="@case:example.test")
    key = uuid4()
    item = api(b,"accounts",body,201,period=period,key=key)
    check(all(item[k] == body[k] for k in ("email", "phone", "digital_address")), "employee contacts")
    check(api(b,"accounts?q=example.test")["items"] == [item], "contact search")
    for field, invalid in (("phone", "12"), ("email", "bad"), ("digital_address", "a\nb")):
        api(b,"accounts",{**body, "login":"invalid",field:invalid},422,period=period,key=uuid4())
    check(api(b,"accounts",body,201,period=period,key=key)==item,"duplicate create")
    diff = api(b,"accounts",{**body,"temporary_password":initial},409,period=period,key=key)
    check(diff["code"]=="key_conflict","different body reused key")
    check(api(b,f"requests/{key}?action=createAccount",period=period)["result_ref"]==item["id"],"receipt")
    api(b,"accounts",{**body,"is_active":True},422,period=period,key=uuid4())
    api(b,"accounts",'{"login":"x","login":"y"}',400,period=period,key=uuid4())
    page = api(b,"accounts?limit=1")
    check(page["total"]==2 and page["next_cursor"],"page")
    check(page["counts"]==dict(total=2,manager=1,analyst=1,reviewer=0,active=2,disabled=0),
          "Counts must cover the entire directory, not the current page")
    check(api(b,"accounts?role=analyst&status=active")["items"]==[item],"combined employee filters")
    api(b,"accounts?status=invalid",expected=400)
    api(b,"accounts?role=operator",expected=400)
    api(b,"accounts?role=manager&limit=1&cursor="+page["next_cursor"],expected=400)
    check(api(b,"accounts?status=disabled")["total"]==0,"disabled filter")
    history=api(b,"audit?account_id="+item["id"])
    check(any(e["action"]=="createAccount" and e["account_ref"]==item["id"] for e in history["items"]),
          "missing account creation history")
    check(all(item["id"] in (e["actor_id"],e["account_ref"]) for e in history["items"]),"unrelated event")
    api(b,"audit?account_id=wrong",expected=400)
    api(b,"accounts?limit=1&cursor="+page["next_cursor"])
    api(b,"accounts?q=case&limit=1&cursor="+page["next_cursor"],expected=400)
    check(api(b,"accounts?q=case")["items"]==[item],"filter")
    check(set(item)=={"id","login","role","is_active","display_name","version","phone","email","digital_address"}, "account disclosure")
    edit = dict(display_name="Disabled",is_active=False,reason="Review")
    api(b,"accounts/"+str(admin.pk),edit,409,period=period,key=uuid4(),version=5,method="put")
    analyst = api(a,"auth/login",dict(login="case",password=temp))
    api(a,"auth/password",dict(current=temp,replacement=changed),period=analyst["period_id"],version=2)
    api(a,"auth/login",dict(login="case",password=changed))
    for path in ("accounts","audit","schema"):
        api(a,path,expected=403)
    url = "accounts/"+item["id"]
    rejected = uuid4()
    api(b,url,edit,409,period=period,key=rejected,version=1,method="put")
    refused = api(b,f"requests/{rejected}?action=updateAccount",period=period)
    check(refused["state"]=="rejected" and refused["result_ref"] is None, "missing refusal receipt")
    conflict = api(b,url,edit,409,period=period,key=rejected,version=4,method="put")
    check(conflict["code"]=="key_conflict","a refused key was reused for a new edit")
    token = uuid4()
    for _ in range(2):
        disabled = api(b,url,edit,period=period,key=token,version=4,method="put")
        check(not disabled["is_active"] and disabled["version"]==5,"disable or replay")
    api(a,"auth/session",expected=403)
    api(a,"auth/login",dict(login="case",password=changed),403)
    filtered=api(b,"accounts?status=disabled&role=analyst")
    check(filtered["total"]==1 and filtered["counts"]["disabled"]==1,"stale account status")
    events = api(b,"audit")
    check(any(e["result"]=="denied" for e in events["items"]), "missing denied audit")
    check(AuditEvent.objects.filter(action="createAccount",result="allowed").count()==1,"replayed effect")
    api(b,"auth/logout",{},period=period)
    check(str(b.cookies[name]["max-age"]) == "0", "explicit logout did not clear cookie")
    api(b,"auth/session",expected=403)
    print("D03.1 access probe passed", flush=True)


if __name__ == "__main__":
    main()
