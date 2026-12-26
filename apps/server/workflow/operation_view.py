"""Scoped projections for the operation table and its attempt inspector."""
from django.db.models import Prefetch

from access.mandates import found, visible
from evidence.models import IntegrityCheck, OperationInput, Output, Reading
from operations.registry import measured, stale
from .composer import check_period
from .draft_input import is_training
from .models import Attempt, Job, Operation

PAGES = {"operations", "outputs"}


def output(row):
    return dict(id=row.pk, attempt_id=row.attempt_id, ordinal=row.ordinal, role=row.role,
                required=row.required, receipt_id=row.receipt_id, state=row.state, reason=row.reason)


def projections(case):
    """Load related rows in batches. Resolve by FK, never by file name or table position."""
    components = {r.settings.get("reader_profile_id"):r for r in measured().filter(kind="reader")}
    attempts = Attempt.objects.filter(engagement=case).order_by("-number").prefetch_related("output_set")
    inputs = OperationInput.objects.filter(engagement=case).select_related("receipt__batch")
    rows = Operation.objects.filter(engagement=case).select_related("task","profile_version__profile").prefetch_related(
        Prefetch("attempt_set", queryset=attempts), Prefetch("operationinput_set", queryset=inputs))
    jobs = {j.attempt_id:j for j in Job.objects.filter(engagement_id=case.id,attempt_id__isnull=False)}
    readings = {r.job_id:r for r in Reading.objects.filter(engagement=case,operation__isnull=False)}
    checks = dict(IntegrityCheck.objects.filter(engagement=case,copy_kind="original")
                  .order_by("receipt_id","-checked_at").distinct("receipt_id").values_list("receipt_id","outcome"))
    from .models import JobEvent
    times = dict(JobEvent.objects.filter(job__engagement_id=case.id,job__attempt_id__isnull=False)
                 .order_by("job_id","-sequence").distinct("job_id").values_list("job_id","occurred_at"))

    # All rows in a task share input mode. Inspect its metadata just once per snapshot.
    training = {}

    def project(op):
        if op.task_id not in training:
            training[op.task_id] = is_training(op.task.summary)
        pin = op.profile_version
        health = None
        if pin:
            component = components.get(str(pin.profile_id))
            health = dict(active=pin.profile.active, readiness=(component.last_state if component else None) or "unknown",
                          stale=stale(component), measured_at=component.last_time if component else None,
                          current_release=component.release if component else None)
        history = list(op.attempt_set.all())
        attempt = history[0] if history else None
        job = jobs.get(attempt.pk) if attempt else None
        reading = readings.get(job.pk) if job else None
        files = list(attempt.output_set.all()) if attempt else []
        receipts = [r.receipt_id for r in op.operationinput_set.all()]
        done, total = op.progress_done, op.progress_total
        return dict(id=op.pk,version=op.version,task_id=op.task_id,task_number=op.task.number,
                    position=op.position,source=op.source,state=op.state,profile_version_id=op.profile_version_id,
                    created_at=op.created_at,activity="Sample" if training[op.task_id] else "File reading",
                    stage=reading.state if reading else None, reason=op.reason,
                    attempt_id=attempt.pk if attempt else None,attempt_number=attempt.number if attempt else None,
                    progress=dict(done=done,total=total,unit=op.unit,percent=100*done//total if total else None),
                    job_id=job.pk if job else None,last_seq=job.last_seq if job else None,
                    last_event_at=times.get(job.pk) if job else None,attempts=len(history),health=health,
                    outputs=len(files) if attempt else None,reader_release=pin.reader_release if pin else None,
                    receipt_ids=receipts,reading_id=reading.pk if reading else None,
                    missing_required=sum(f.required and f.state in ("missing","failed") for f in files) if files else None,
                    integrity=checks.get(receipts[0],"unknown") if receipts else "unknown")
    return rows, project, jobs, readings, times


def listing(request, live, action, pk):
    if action == "outputs":
        case = found(visible(request.actor), attempt__pk=pk)
        check_period(request, live, case)
        return Output.objects.filter(engagement=case, attempt_id=pk), output
    case = found(visible(request.actor), pk=pk)
    check_period(request, live, case)
    return projections(case)[:2]


def detail(request, live, pk):
    case = found(visible(request.actor), operation__pk=pk)
    check_period(request, live, case)
    rows, project = projections(case)[:2]
    request.target = found(rows, pk=pk)
    return project(request.target)
