"""Process independent, already-deposited evidence on two bounded local lanes."""
from concurrent.futures import ThreadPoolExecutor
import logging
from time import monotonic

from django.db import connections, transaction

from access.mandates import bump, visible
from access.models import Account, RequestRecord
from access.services import Denied, lock_directory
from findings.import_outcome import summarize
from workflow.jobs import now
from workflow.models import Job, Operation
from . import custody, isolation
from .contracts import PACKAGES
from .mapped import MEDIA
from .models import Observation, ProfileVersion, Reading, ReadingIssue, WorkingCopy
from .reader import MAX_ROWS, failure
from .readings import eligible


def permitted(row, request):
    """Check assignment and publication both before dispatch and before accepting any output."""
    actor = Account.objects.only("id","role","is_active").get(pk=request.actor_id)
    if not (actor.is_active and actor.role == "analyst" and
            visible(actor).filter(pk=row.engagement_id, period=request.period_key).exists()):
        return False
    profile = ProfileVersion.objects.select_related("profile").get(pk=row.profile_version_id)
    if row.operation_id:
        # A superseded publication is still trusted for already confirmed work.
        return profile.state in ("published","retired") and Operation.objects.filter(
            pk=row.operation_id, state__in=("running","pausing")).exclude(task__state="cancelling").exists()
    try:
        eligible(profile, row.receipt)
    except Denied:
        return False
    return True


def process(row, job, request):
    if not permitted(row, request):
        return failure("authority_or_reader")
    copy = WorkingCopy.objects.filter(receipt=row.receipt, state="ready").order_by("-ordinal").first()
    if not copy or custody.measure(row.receipt, job) is None:
        return failure("original_blocked")
    data = custody.measure(row.receipt, job, copy)
    if not data:
        return failure("copy_blocked")
    settings = row.operation.effective_values if row.operation_id else row.profile_version.defaults
    return isolation.run(row.source, data, settings)


@transaction.atomic
def consume(source):
    """Lock one job, not the whole catalog, while the isolated process runs.

    An interrupted transaction leaves the job queued. Only a verified result and its
    terminal event commit together. The reader has no external side effects.
    """
    jobs = Job.objects.filter(owner_type="evidence.read", state="queued", reading__source=source)
    job = jobs.select_for_update(of=("self",),skip_locked=True).order_by("created_at","id").first()
    if not job:
        return
    row = Reading.objects.select_related("receipt","profile_version","batch").get(job=job)
    request = RequestRecord.objects.only("actor_id","period_key").get(pk=job.request_id)
    result = process(row, job, request)
    lock_directory()
    if not permitted(row, request):
        result = failure("authority_or_reader")
    state = result["state"]
    observations = [
        Observation(reading=row, engagement_id=row.engagement_id, batch_id=row.batch_id,
            ordinal=i, kind=item["kind"], locator={"path":item["locator"],"fields":item["paths"]},
            raw_value=item["raw"] if source in MEDIA else item["fields"],
            normalized=item["fields"], observed_at=row.batch.observed_at)
        for i,item in enumerate(result["rows"], 1)]
    Observation.objects.bulk_create(observations, batch_size=200)
    ReadingIssue.objects.bulk_create([
        ReadingIssue(reading=row, code=issue["code"], locator={"path":issue["locator"]},
                     impact="partial" if state=="partial" else "blocking",
                     detail=(f"Exceeded {MAX_ROWS[source]:,} observations per file."
                             if issue["code"] == "row_limit" else issue["code"].replace("_"," ").capitalize()))
        for issue in result["issues"]])
    counts = {"observations":len(observations) if state!="failed" else None}
    if source in ("nmap","nuclei") and state != "failed":
        counts["outcome"] = summarize(row, observations, len(result["issues"]))
    bump(row, ended_at=now(), state=state, counts=counts)
    custody.event(job, "failed" if state=="failed" else "done", "reading_"+state)


def run_once(source):
    """Each thread owns and closes its database connection."""
    try:
        consume(source)
    finally:
        connections.close_all()


class ReaderLanes:
    """One slot per file family. A slow XML parse cannot stall JSONL or AMQP heartbeats."""
    def __init__(self):
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="evidence")
        self.active = {}
        self.next_tick = 0

    def tick(self):
        if monotonic() < self.next_tick:
            return
        self.next_tick = monotonic()+1
        pending = set(Reading.objects.filter(state="running").values_list("source",flat=True).distinct())
        for source in PACKAGES:
            prior = self.active.get(source)
            if prior and not prior.done():
                continue
            if prior and prior.exception():
                logging.getLogger(__name__).error("Reading transaction failed (%s)", type(prior.exception()).__name__)
            self.active.pop(source, None)
            if source in pending:
                self.active[source] = self.pool.submit(run_once, source)
