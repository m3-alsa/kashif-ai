"""D05.1. A layout names resources, never capabilities or cached results."""
from uuid import UUID, uuid5

from django.db.models import Max, Prefetch

from access import services
from access.mandates import found, require, visible
from access.models import ViewPreference
from workflow.interventions import authorized
from workflow.models import Attempt, Job, JobEvent, Operation
from workflow.sample import CHILD
from .inputs import identifier, json_body, number

VIEW = "operations"
COLUMNS = {"operation", "task", "activity", "state", "stage", "progress", "reason", "attempt",
           "updated", "release", "profile", "outputs", "host", "service", "integrity", "health",
           "receipt", "missing", "checked", "stored", "reading", "next"}
BASE = {"engagement_id", "period_id", "operation_id", "tab"}


def sample_output(attempt_id):
    """Stable contract fixture for a sample attempt. Never a receipt or file identifier."""
    return str(uuid5(attempt_id, "D05.1-output"))


def validate(data):
    require(data.keys() == {"theme", "density", "columns", "widths", "pinned"}, "layout")
    require(data["theme"] in ("light","dark") and data["density"] in ("compact","comfortable"), "theme")
    cols, widths, pins = data["columns"], data["widths"], data["pinned"]
    require(isinstance(cols,list) and cols and cols[0]=="operation" and len(cols)<=len(COLUMNS)
            and all(isinstance(c,str) and c in COLUMNS for c in cols) and len(set(cols))==len(cols), "columns")
    require(isinstance(widths,list) and len(widths)==len(cols)
            and all(type(w) is int and 100<=w<=420 for w in widths), "widths")
    require(isinstance(pins,list) and len(pins)<=2, "pinned")
    for pin in pins:
        require(isinstance(pin,dict) and BASE<=pin.keys()<=BASE|{"attempt_id","output_id"}
                and pin["tab"] in ("status","timeline","outputs","findings"), "pinned")
        require(("output_id" in pin)==(pin["tab"]=="outputs")
                and ("output_id" not in pin or "attempt_id" in pin), "pinned")
        for field in pin.keys()-{"tab"}:
            value = pin[field]
            try:
                require(isinstance(value,str) and str(UUID(value))==value, "pinned")
            except ValueError:
                raise services.Denied("invalid",422,field="pinned") from None
    require(len({(p["operation_id"],p.get("attempt_id")) for p in pins})==len(pins), "pinned")


def allowed(actor, live, pin):
    """Verify the entire chain again, including replay and return to the same analyst."""
    case = visible(actor).filter(pk=pin["engagement_id"]).first()
    if not case or str(getattr(case,"period",live.id))!=pin["period_id"]:
        return False
    op = Operation.objects.filter(pk=pin["operation_id"], engagement=case)
    if "attempt_id" not in pin:
        return op.exists()
    attempt = Attempt.objects.filter(pk=pin["attempt_id"],operation__in=op,engagement=case).first()
    return bool(attempt and ("output_id" not in pin or pin["output_id"]==sample_output(attempt.pk)))


def preferences(request, live):
    # authorize() holds the account row lock, including on concurrent first writes.
    actor = request.actor
    owned = ViewPreference.objects.filter(account=actor, view_key=VIEW)
    if request.method=="PUT":
        raw = request.headers.get("X-Expected-Version","")
        expected = 0 if raw=="0" else number(raw,9007199254740991)
        key = identifier(request,"Idempotency-Key")
        data = json_body(request)
        validate(data)
        if not all(allowed(actor,live,p) for p in data["pinned"]):
            raise services.Denied("forbidden")

        def apply():
            row = owned.first()
            if not row:
                if expected:
                    raise services.Denied("version_conflict",409)
                return ViewPreference.objects.create(account=actor,view_key=VIEW,layout=data)
            services.require_version(row,expected)
            row.version += 1
            row.layout = data
            row.save(update_fields=["layout","version"])
            return row

        row = services.recorded_write(request,live,"saveLayout",key,expected,data,ViewPreference,apply)
        if isinstance(row,services.Denied):
            return row
    else:
        row = found(owned)
    request.target = row
    return dict(row.layout, version=row.version,
                pinned=[p for p in row.layout["pinned"] if allowed(actor,live,p)])


def snapshot(request, live, pk):
    """Read only the authorized engagement. Samples have no evidence or finding records."""
    case = authorized(request,live,pk)
    request.target = case
    attempts = Attempt.objects.filter(engagement=case).order_by("-number")
    operations = (Operation.objects.filter(engagement=case,task__engagement=case)
                  .select_related("task","profile_version")
                  .prefetch_related(Prefetch("attempt_set",queryset=attempts))
                  .order_by("-task__number","position"))
    # Use the child's event time, never the browser refresh time or a file timestamp.
    updates = dict(JobEvent.objects.filter(job__engagement_id=pk,job__attempt_id__isnull=False)
                   .values("job__attempt_id").annotate(latest=Max("occurred_at"))
                   .values_list("job__attempt_id","latest"))
    jobs = dict(Job.objects.filter(engagement_id=pk,owner_type=CHILD).values_list("attempt_id","id"))
    rows = []
    for op in operations:
        profile = op.profile_version
        history = [dict(id=a.pk, job_id=jobs.get(a.pk), number=a.number, started=a.started_at, ended=a.ended_at,
                        outcome=a.outcome, reason=a.reason, updated=updates.get(a.pk), output_id=sample_output(a.pk))
                   for a in op.attempt_set.all()]
        rows.append(dict(id=op.pk, task_id=op.task_id, task_number=op.task.number, task_name=op.task.name,
                         position=op.position, source=op.source, state=op.state, reason=op.reason,
                         done=op.progress_done, total=op.progress_total, attempts=history,
                         release=profile.reader_release if profile else None,
                         profile=profile.revision if profile else None))
    authorized(request,live,pk)
    return dict(id=pk,period_id=identifier(request,"X-Period-ID"),name=case.name,rows=rows)
