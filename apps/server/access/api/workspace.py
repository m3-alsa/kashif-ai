"""D05.1. A layout names resources, never capabilities or cached results."""
from uuid import UUID, uuid5

from evidence.models import Output
from workflow.operation_view import projections, output

from access import services
from access.mandates import found, require, visible
from access.models import ViewPreference
from workflow.interventions import authorized
from workflow.models import Attempt, Operation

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
    if not attempt or "output_id" not in pin:
        return bool(attempt)
    if "sample" in attempt.operation.task.summary:
        return pin["output_id"] == sample_output(attempt.pk)
    return Output.objects.filter(pk=pin["output_id"], attempt=attempt, engagement=case).exists()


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
    operations, project, jobs, readings, times = projections(case)
    rows = []
    for op in operations.order_by("-task__number","position"):
        projection = project(op)
        sample = projection["activity"] == "Sample"
        history = []
        for attempt in op.attempt_set.all():
            job = jobs.get(attempt.pk)
            reading = readings.get(job.pk) if job else None
            files = [output(f) for f in attempt.output_set.all()]
            history.append(dict(id=attempt.pk, job_id=job.pk if job else None, number=attempt.number,
                started=attempt.started_at, ended=attempt.ended_at, outcome=attempt.outcome,
                reason=attempt.reason, updated=times.get(job.pk) if job else None,
                output_id=sample_output(attempt.pk) if sample else files[0]["id"] if files else None,
                outputs=files, reading_id=reading.pk if reading else None))
        link = next(iter(op.operationinput_set.all()), None)
        source = None
        if link:
            receipt = link.receipt
            source = dict(id=receipt.pk, batch_id=receipt.batch_id, number=receipt.number,
                          name=receipt.original_name, received=receipt.received_at,
                          observed=receipt.batch.observed_at, coverage=receipt.batch.completeness)
        rows.append(dict(**{k:v for k,v in projection.items() if k!="attempts"},
                         task_name=op.task.name, done=op.progress_done, total=op.progress_total,
                         attempts=history, sample=sample, file=source,
                         release=op.profile_version.reader_release if op.profile_version else None,
                         profile=op.profile_version.revision if op.profile_version else None))
    authorized(request,live,pk)
    return dict(id=pk,period_id=identifier(request,"X-Period-ID"),name=case.name,rows=rows)
