"""Keep stale HTTP replies from undoing a newer login in another tab."""
from django.conf import settings
from django.contrib.sessions.middleware import SessionMiddleware


class KashifSessionMiddleware(SessionMiddleware):
    def process_response(self, request, response):
        # Django expires an empty cookie even on a read. A late poll carrying a
        # revoked key must not delete the browser's replacement cookie. Retain
        # Django's Vary header, expiry handling and explicit logout/password flush.
        response = super().process_response(request, response)
        name = settings.SESSION_COOKIE_NAME
        cookie = response.cookies.get(name)
        if cookie is not None and str(cookie["max-age"]) == "0":
            if request.method != "POST" or not request.session.modified or response.status_code >= 400:
                del response.cookies[name]
        return response
