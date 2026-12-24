"""Run one local inference outside database transactions. Discard late responses."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from time import monotonic, sleep

from django.conf import settings
from django.db import transaction
from django.utils.timezone import now

from access.mandates import bump, require, visible
from access.models import Account
from access.services import Denied, lock_directory
from operations.models import Component, HealthMeasurement
from operations.public import seconds

from . import assistance as service, local_model as model
from .models import SuggestionRequest, ReportVersion


def credential():
    return Path(settings.EVIDENCE_ROOT).parent / "lm-token.txt"


def available(release):
    return "ready" if settings.ENVIRONMENT=="test" else model.diagnostic(release,credential())


def infer(release,rows):
    if settings.ENVIRONMENT=="test":
        # The isolated test database deliberately has no access to local credentials.
        sleep(2)
        return model.validate(rows,dict(items=[dict(id=r["id"],title="Example control",
            action="Document the owner.",reason="Test only.",limits="Simulated input.") for r in rows]))
    return model.generate(release,rows,credential())


def validate_scope(row):
    """Recheck assignment, authority, report and model settings at each commit boundary."""
    signer = row.authority
    actor = Account.objects.only("id","is_active","role").get(pk=signer.actor_id)
    require(actor.is_active and actor.role=="reviewer")
    require(visible(actor).filter(pk=row.engagement_id,period=signer.assignment_id,
                                  scope_version_id=signer.scope_version_id).exists())
    require(not ReportVersion.objects.filter(decision_id=row.decision_id).exists())
    component = Component.objects.get(code=service.CODE)
    items = list(row.suggestionitem_set.select_related("item").order_by("item__ordinal"))
    source = [i.item for i in items]
    require(component.active and row.context_digest==service.fingerprint(row.snapshot,source,component))
    return items,service.inputs(source)


@transaction.atomic
def claim():
    lock_directory()
    rows = SuggestionRequest.objects.select_for_update()
    active = rows.filter(state="working").first()
    if active:
        if active.job.jobevent_set.order_by("-sequence").first().occurred_at < now()-timedelta(seconds=model.TIMEOUT+5):
            service.finish(active,"timeout")
        return
    row = rows.filter(state="queued").order_by("created_at","pk").first()
    if not row:
        return
    try:
        _,context = validate_scope(row)
    except Denied:
        service.finish(row,"failed")
        return
    bump(row,state="working")
    service.event(row.job,"waiting","suggestion_working")
    return row.pk,row.model_release,context


@transaction.atomic
def complete(pk,result,state):
    lock_directory()
    row = SuggestionRequest.objects.select_for_update().filter(pk=pk,state="working").first()
    if not row:
        return
    try:
        items,context = validate_scope(row)
    except Denied:
        service.finish(row,"failed")
        return
    if state=="succeeded":
        for entry,ref in zip(items,context,strict=True):
            bump(entry,proposal=result[ref["id"]])
    service.finish(row,state)


class Advisor:
    """Only the main worker thread touches Django. The model has one bounded lane."""

    def __init__(self):
        self.lane = ThreadPoolExecutor(max_workers=1)
        self.pending = None
        self.check_at = self.next_tick = 0
        self.version = None

    def tick(self,admit=True):
        stamp = monotonic()
        if stamp<self.next_tick:
            return
        self.next_tick = stamp+.5
        if self.pending:
            done = self.pending.done()
            if not done and stamp-self.started<model.TIMEOUT:
                return
            if self.probe:
                if not done:
                    return
                reason = "offline" if self.pending.exception() else self.pending.result()
                HealthMeasurement.objects.create(component_id=self.component,measured_at=now(),
                    readiness="ready" if reason=="ready" else "unavailable",
                    metrics={"version":self.version,"diagnostic":reason})
            elif self.request:
                if stamp-self.started>=model.TIMEOUT or (done and isinstance(self.pending.exception(),TimeoutError)):
                    complete(self.request,None,"timeout")
                elif self.pending.exception():
                    complete(self.request,None,"failed")
                else:
                    complete(self.request,self.pending.result(),"succeeded")
                self.request = None
            if not done:
                return
            self.pending = None
        row = Component.objects.get(code=service.CODE)
        if row.active and (row.version!=self.version or stamp>=self.check_at):
            self.started = stamp
            self.check_at = stamp+seconds(row.settings,"sample_interval_seconds")
            self.component,self.version,self.probe = row.pk,row.version,True
            self.pending = self.lane.submit(available,row.release)
        elif admit and SuggestionRequest.objects.filter(state__in=service.OPEN).exists():
            work = claim()
            if work:
                self.request,release,context = work
                self.probe,self.started = False,stamp
                self.pending = self.lane.submit(infer,release,context)
