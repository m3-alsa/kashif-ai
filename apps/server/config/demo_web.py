"""Serve only the bundled laptop console in demo. Never expose the source or evidence tree."""
from pathlib import Path
import re

from django.http import Http404, StreamingHttpResponse
from django.views.decorators.http import require_safe

WEB = Path(__file__).resolve().parents[2] / "web" / "dist"
PAGES = frozenset("""
login accounts audit password dictionary knowledge engagements components storage followups
findings submissions reports assets files workspace monitor composer integrations
integrations/nmap integrations/nuclei integrations/csv sample readiness
integrations/mapped_json integrations/mapped_jsonl integrations/mapped_csv
integrations/mapped_xml integrations/mapped_yaml
integrations/mapped_html integrations/mapped_txt integrations/mapped_xlsx
integrations/mapped_installed
""".split())
TYPES = {".ico": "image/x-icon", ".png": "image/png", ".html": "text/html; charset=utf-8",
         ".woff2": "font/woff2", ".css": "text/css", ".js": "text/javascript"}


def web_resource(path):
    """Deep links render the shell. Unknown API and asset requests remain real 404s."""
    page = path.removesuffix("/")
    if not page or page in PAGES or re.fullmatch(r"(?:sample/)?engagements/142(?:/[\w-]+)*", page):
        return "index.html"
    if path in {"design.html", "favicon.ico", "mark.png", "logo.png"} or re.fullmatch(r"assets/[\w-]+\.(?:js|css|woff2)", path):
        return path
    return None


@require_safe
def console(request, resource):
    name = web_resource(resource)
    if not name:
        raise Http404
    file = WEB / name
    if not file.is_file() or file.resolve() != file:
        raise Http404
    # Read only bounded UI assets in the sync view. ASGI consumes the response asynchronously.
    if file.stat().st_size > 8 * 1024 * 1024:
        raise Http404
    data = file.read_bytes()

    async def chunks():
        for offset in range(0, len(data), 16384):
            yield data[offset:offset + 16384]

    response = StreamingHttpResponse(chunks(), content_type=TYPES[file.suffix])
    response["Cache-Control"] = "no-store" if name.endswith(".html") else "no-cache"
    response["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:8012 ws://localhost:8012; "
        "frame-ancestors 'none'; frame-src blob:; base-uri 'none'; object-src 'none'; form-action 'self'"
    )
    return response
