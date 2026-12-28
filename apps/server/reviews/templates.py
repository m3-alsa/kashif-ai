"""Organization templates contain neither report text nor evidence references."""
from django.db import connection

from access.api.inputs import identifier, json_body, number
from access.mandates import found, require
from access.models import Assignment
from access.services import Denied, recorded_write
from .document import template
from .models import ReportTemplate
from .reports import authorized, context


def catalog(request,live,pk):
    case,period = context(request,live,"editor",pk)
    if not authorized(case):
        raise Denied("forbidden")
    if request.method=="POST":
        raw = request.headers.get("X-Expected-Version","")
        expected = 0 if raw=="0" else number(raw,9007199254740991)
        key = identifier(request,"Idempotency-Key")
        data = json_body(request)
        try:
            template(data)
        except ValueError:
            raise Denied("invalid",422,field="style") from None
        actor = request.actor
        assignment = found(Assignment.objects.all(),pk=period,account=actor,engagement=case)
        family = data["name"].casefold()

        def publish():
            # Protect the first insert as well as later revisions across different reviewers.
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_xact_lock(37003)")
            rows = ReportTemplate.objects.all()
            latest = rows.filter(family=family).order_by("-version").first()
            if expected!=(latest.version if latest else 0):
                raise Denied("version_conflict",409)
            require(latest or rows.values("family").distinct().count()<64,"name")
            return ReportTemplate.objects.create(name=data["name"],author=actor,family=family,
                version=expected+1,layout=dict(style=data["style"],kinds=data["kinds"]))

        row = recorded_write(request,assignment,"saveReportTemplate",key,expected,data,ReportTemplate,publish)
        if isinstance(row,Denied):
            return row
        request.target = row
    latest = ReportTemplate.objects.order_by("family","-version").distinct("family").values("pk")
    rows = ReportTemplate.objects.filter(pk__in=latest).order_by("-created_at","pk")
    return dict(items=[dict(id=r.pk,name=r.name,version=r.version,**r.layout) for r in rows])
