"""Ordered windows over the authorized projection. No client-supplied ORM paths."""
import json

from django.core import signing
from django.db.models import Case, F, Value, When
from django.db.models.functions import Lower

from access.services import Denied, digest
from .rules import LEVELS


def ordering(value):
    if value == "priority":
        # Preserve the existing desk ranking. Unranked rows retain newest-first order.
        return [
            F("priority").asc(nulls_last=True),
            Case(When(priority__isnull=False, then=F("importance"))).desc(nulls_last=True),
            Case(When(priority__isnull=False, then=F("created_at"))).asc(nulls_last=True),
            F("created_at").desc(), "pk",
        ]
    fields = {
        "title": Lower("display_title"), "asset_name": Lower("asset_label"),
        "verdict": F("verdict"), "source": Lower("reader_source"), "last_seen": F("last_observed"),
        "severity": Case(*(When(reported=name, then=Value(i)) for i,name in enumerate(LEVELS)),
                         default=Value(len(LEVELS)-1)),
    }
    columns, seen = [], set()
    for key in value.split(","):
        name = key.removeprefix("-")
        if name not in fields or name in seen or len(seen)>=3:
            raise Denied("invalid",400)
        seen.add(name)
        expr = fields[name]
        columns.append(expr.desc(nulls_last=True) if key.startswith("-") else expr.asc(nulls_last=True))
    return [*columns, "pk"]


def ordered_page(request, live, rows, project, scope, size):
    """A changed membership or ranking invalidates continuation instead of skipping or repeating a row."""
    order = request.GET["order"]
    ranked = rows.order_by(*ordering(order))
    # Only identifiers and versions enter the snapshot. Details are fetched for one page.
    snapshot = list(ranked.values_list("pk","version"))
    salt = digest("findings-page",json.dumps([live.pk,scope,order,size,snapshot],default=str))
    start = 0
    if "cursor" in request.GET:
        token = request.GET["cursor"]
        try:
            if len(token)>2048:
                raise ValueError
            start = signing.loads(token,salt=salt,max_age=900)
            if type(start) is not int or not 0<start<len(snapshot):
                raise ValueError
        except (ValueError,signing.BadSignature):
            raise Denied("invalid_cursor",400) from None
    stop = start+size
    chunk = snapshot[start:stop]
    window = list(ranked.filter(pk__in=[key for key,_ in chunk]))
    if [(row.pk,row.version) for row in window]!=chunk:
        raise Denied("invalid_cursor",400)
    after = signing.dumps(stop,salt=salt) if stop<len(snapshot) else None
    return dict(items=[project(row) for row in window], total=len(snapshot), next_cursor=after)
