"""Coordinate saved files only. The reader lane owns the isolated parse and integrity checks."""
from uuid import uuid4

from access.mandates import bump
from evidence import custody
from evidence.models import OperationInput, Output, Reading, ReadingContext
from . import jobs, sample
from .models import Attempt, Job


def begin(op, root):
    """Each retry gets a distinct attempt, job and reading under the original input context."""
    link = OperationInput.objects.get(operation=op)
    context = ReadingContext.objects.get(input_id=link.pk)
    previous = op.attempt_set.order_by("-number").first()
    stamp = jobs.now()
    attempt = Attempt.objects.create(operation=op, engagement_id=op.engagement_id, previous=previous,
        number=previous.number+1 if previous else 1, started_at=stamp,
        reason=op.checkpoint["retry"] if previous else None)
    child = Job.objects.create(operation_id=op.pk, attempt_id=attempt.pk, engagement_id=op.engagement_id,
        owner_ref=link.receipt_id, owner_type="evidence.read", queue=custody.QUEUE,
        request_id=op.task.summary.get('resume_request', root.request_id), effect_key=uuid4())
    Reading.objects.create(context=context, receipt_id=link.receipt_id, batch_id=link.receipt.batch_id,
        job=child, operation=op, input_id=link.pk, source=op.source, engagement_id=op.engagement_id,
        profile_version=op.profile_version, reader_release=op.profile_version.reader_release, started_at=stamp)
    sample.change(op, "running", None, unit="files", progress_done=0, progress_total=1)
    custody.event(child, "queued", "reading_requested")


def advance(task, op, stop=False):
    """Finish at the file boundary. Never claim cancellation before the reader has settled."""
    attempt = op.attempt_set.filter(outcome="running").first()
    cancel = stop or op.state == "cancelling"
    if not attempt:
        if cancel:
            sample.change(op, "cancelled", "cancelled")
        return
    reading = Reading.objects.get(job__attempt_id=attempt.id)
    if reading.state == "running":
        if cancel:
            sample.change(op, "cancelling", "cancel_requested")
        return
    state = {"complete":"completed", "failed":"failed", "partial":"partial"}[reading.state]
    if cancel:
        state = "cancelled"
    reason = None if state == "completed" else "reading_" + state
    saved = state in ("completed","partial")
    # The output points at the contributing file. Observations are stored on the reading.
    Output.objects.create(attempt=attempt, engagement_id=op.engagement_id, role="source",
        receipt_id=reading.receipt_id if saved else None, reason=reason,
        state="saved" if state=="completed" else "partial" if state=="partial" else "failed")
    bump(attempt, outcome=state, ended_at=reading.ended_at)
    sample.change(op, state, reason, progress_done=int(saved))
