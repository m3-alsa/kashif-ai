"""Shared task scheduler. Synthetic checkpoints stay separate from saved-file work."""
from datetime import timedelta
from uuid import uuid4

from django.conf import settings
from django.db.models import Max

from access.mandates import bump, require
from . import jobs
from .models import Attempt, Dependency, Effect, Job, JobEvent, JobLease, Operation, OutboxEvent, Task

QUEUE = "kashif.sample.v1"
ROOT = "sample.workflow"
EVIDENCE = "evidence.workflow"
ROOTS = (ROOT, EVIDENCE)
CHILD = "sample.attempt"
FINAL = {"completed","partial","cancelled","skipped"}
CLOSED = {"completed","partial","cancelled","failed"}
STEP = timedelta(seconds=.45 if settings.ENVIRONMENT=="test" else 2)
CAPACITY = 2


def record(job, state, code, *, op=None, delay=None):
    """Persist the cursor and its optional wake-up in one transaction with the state change."""
    stamp = jobs.now()
    bump(job, state=state, last_seq=job.last_seq+1, available_at=stamp+(delay or timedelta()))
    data = {"state":op.state if op else state, "reason_code":code}
    if op:
        data.update(attempt_id=str(job.attempt_id), progress=dict(done=op.progress_done,
                    total=op.progress_total,unit=op.unit,percent=100*op.progress_done//op.progress_total))
    event = JobEvent.objects.create(job=job,sequence=job.last_seq,category="state",occurred_at=stamp,
                                     contract_version=1,data=data)
    if delay is not None:
        dispatch(job,event)


def dispatch(job, event):
    OutboxEvent.objects.create(job=job, topic=QUEUE, message_id=uuid4(), event_ref=event.pk,
                               contract_version=1, available_at=job.available_at)


def launch(draft, case, context, request_id, scenario):
    """Clone a saved graph. No real receipts, reader binaries or input files are accessed."""
    require(draft.state=="draft" and scenario in ("normal","failure","unknown","transient"))
    from .draft_input import PREVIEWS
    original = list(draft.operation_set.select_related("profile_version__profile").order_by("position"))
    require(0 < len(original) <= 50,"rows")
    number = Task.objects.filter(engagement=case).aggregate(n=Max("number"))["n"]+1
    # The caller holds the directory lock shared with publication and withdrawal.
    ids = {op.pk:uuid4() for op in original}
    metadata = draft.summary["draft_rows"]
    summary = dict(sample=scenario, size=len(original), source=str(draft.pk),
                   draft_rows={str(ids[o.pk]): metadata[str(o.pk)] for o in original})
    task = Task.objects.create(engagement=case,creator_id=context.actor_id,name=draft.name,
             policy=draft.policy,number=number,summary=summary,state="queued",
             confirmed_at=context.decided_at,confirmation_id=context.id)
    for op in original:
        pin = op.profile_version
        require(pin and pin.profile.active and pin.state=="published"
                and op.source in PREVIEWS and metadata[str(op.pk)]["inputs"] == [{"role":"primary","receipt_id":PREVIEWS[op.source]}], "rows")
        Operation.objects.create(pk=ids[op.pk],task=task,engagement=case,position=op.position,
            state="queued",source=op.source,profile_version=pin,overrides=op.overrides,
            effective_values={**pin.defaults,**op.overrides},unit="blocks",progress_done=0,
            progress_total=13 if op.position==2 else 4)
    Dependency.objects.bulk_create([Dependency(task=task,consumer_operation_id=ids[e.consumer_operation_id],
        provider_operation_id=ids[e.provider_operation_id],required_output_role="@complete")
        for e in draft.dependency_set.all()])
    root = Job.objects.create(engagement_id=case.id,owner_ref=task.id,owner_type=ROOT,
                              queue=QUEUE,effect_key=task.id,request_id=request_id)
    record(root,"queued","sample_created",delay=timedelta())
    return task


def parents(task):
    graph = {}
    for link in task.dependency_set.all():
        graph.setdefault(link.consumer_operation_id,set()).add(link.provider_operation_id)
    return graph


def change(op, state, reason=None, **values):
    if (op.state,op.reason)!=(state,reason) or values:
        bump(op,state=state,reason=reason,**values)


def intervene(task, root, rows, op, action, reason, request_id=None):
    """Acknowledge intent first. The worker alone closes a running attempt."""
    require(task.state not in CLOSED | {"draft","cancelling","pausing"})
    uncertain = any(r.reason=="unknown" for r in rows)
    require(not uncertain or (action=="reconcile" and op and op.reason=="unknown"))
    if op is None:
        if action=="pause":
            require(task.state in ("running","queued"))
            for r in rows:
                if r.state=="running":
                    change(r,"pausing","safe_point")
            state="pausing"
        elif action=="resume":
            require(task.state in ("paused","waiting") and not any(r.state=="failed" for r in rows))
            for r in rows:
                if r.state=="paused":
                    require(r.checkpoint and r.checkpoint["done"]==r.progress_done)
                    change(r,"running")
            state="running"
        else:
            state="cancelling"
    else:
        require(task.state!="paused" and op.state not in FINAL | {"cancelling","paused"})
        state="running"
        if action=="cancel":
            change(op,"cancelling","cancel_requested")
        elif action=="skip":
            require(op.state in ("waiting","queued","failed"))
            change(op,"skipped","manual_skip")
        elif action=="retry":
            require(op.state=="failed" and not Effect.objects.filter(job__operation_id=op.pk).exists())
            change(op,"queued",None,progress_done=0,checkpoint={"retry":reason})
        else:
            require(op.reason=="unknown")
            attempt=Attempt.objects.get(operation=op,outcome="unknown")
            job=Job.objects.get(attempt_id=attempt.pk)
            # Absence alone cannot prove a failed write. Leave the row blocked without proof.
            require(Effect.objects.filter(job=job).exists())
            bump(attempt,outcome="completed",ended_at=jobs.now())
            change(op,"completed")
            record(job,"done","matched_receipt",op=op)
    if state=="running" and not any(r.state=="failed" or r.reason=="unknown" for r in rows):
        for r in rows:
            if r.state=="paused" and r.reason=="decision":
                require(r.checkpoint and r.checkpoint["done"]==r.progress_done)
                change(r,"running")
    # Preserve the original confirmation. Only an explicit resume/retry renews authority.
    extra = {}
    if root.owner_type == EVIDENCE and action in ("resume","retry"):
        require(request_id)
        extra["summary"] = {**task.summary, "resume_request":str(request_id)}
    bump(task,state=state,**extra)
    record(root,"queued",action+"_requested",delay=timedelta())


def begin(op):
    previous=op.attempt_set.order_by("-number").first()
    attempt=Attempt.objects.create(operation=op,engagement_id=op.engagement_id,previous=previous,
        number=previous.number+1 if previous else 1,started_at=jobs.now(),
        reason=(op.checkpoint or {}).get("retry") if previous else None)
    child=Job.objects.create(operation_id=op.pk,attempt_id=attempt.pk,engagement_id=op.engagement_id,
        owner_ref=op.pk,owner_type=CHILD,queue=QUEUE,effect_key=attempt.pk)
    change(op,"running")
    record(child,"queued","started",op=op)


def receipt(job):
    """The synthetic effect and short lease commit together. A redelivery cannot repeat either."""
    stamp=jobs.now()
    worker=uuid4()
    bump(job,state="leased",worker_ref=worker,lease_generation=job.lease_generation+1,lease_until=stamp+jobs.LEASE)
    grant=JobLease.objects.create(job=job,generation=job.lease_generation,worker_ref=worker,
                                  starts_at=stamp,expires_at=job.lease_until)
    Effect.objects.create(job=job,lease=grant,owner_type=CHILD,effect_key=job.effect_key,result_ref=uuid4())
    jobs._release(grant,jobs.now())
    bump(job,state="done",worker_ref=None,lease_until=None)


def advance(task, op, stop=False):
    """One neutral block is the safe unit. Pause/resume keeps the attempt and committed offset."""
    attempt=op.attempt_set.filter(outcome="running").first()
    if stop or op.state=="cancelling":
        change(op,"cancelled","cancelled")
        if attempt:
            bump(attempt,ended_at=jobs.now(),outcome="cancelled")
            record(Job.objects.get(attempt_id=attempt.pk),"cancelled","cancelled",op=op)
        return
    if not attempt:
        return
    job=Job.objects.get(attempt_id=attempt.pk)
    done=op.progress_done+1
    sample=task.summary["sample"]
    fault=op.position==min(2,task.summary["size"]) and attempt.number==1
    if done==op.progress_total:
        receipt(job)
        unknown=fault and sample=="unknown"
        bump(attempt,outcome="unknown" if unknown else "completed",ended_at=jobs.now())
        change(op,"waiting" if unknown else "completed","unknown" if unknown else None,progress_done=done)
        record(job,"reconcile" if unknown else "done",op.reason or "completed",op=op)
    elif task.state=="pausing":
        change(op,"paused","checkpoint",progress_done=done,checkpoint={"done":done})
        record(job,"waiting","checkpoint",op=op)
    elif done>=2 and fault and sample in ("failure","transient"):
        bump(attempt,outcome="failed",ended_at=jobs.now())
        if sample=="transient":
            change(op,"waiting","backoff",checkpoint={"retry":"temporary", "due":(jobs.now()+timedelta(seconds=5)).timestamp()})
        else:
            change(op,"failed","sample_failure")
        record(job,"failed",op.reason,op=op)
    else:
        change(op,"running",progress_done=done)
        record(job,"queued","block",op=op)


def settle(task, root, rows):
    """Respect dependencies before capacity, propagate gaps transitively and preserve independent work."""
    from . import evidence_run
    real = root.owner_type == EVIDENCE
    step = evidence_run.advance if real else advance
    links=parents(task)
    by_id={r.id:r for r in rows}
    cancelling=task.state=="cancelling"
    for op in rows:
        if op.state in ("running","pausing","cancelling") or (cancelling and op.state not in FINAL):
            step(task,op,cancelling)
    failed=any(r.state=="failed" for r in rows)
    if failed and task.policy=="stop_remaining":
        for op in rows:
            if op.state not in FINAL and op.state!="failed" and op.reason!="unknown":
                step(task,op,True)
    while True:
        lost=[r for r in rows if r.state in ("waiting","queued") and
              any(by_id[p].state in ("skipped","cancelled","partial") for p in links.get(r.id,()))]
        if not lost:
            break
        for op in lost:
            change(op,"skipped","dependency_lost")
    held=task.state=="pausing" or (failed and task.policy=="wait") or any(r.reason=="unknown" for r in rows)
    if held and task.state!="pausing" and not real:
        for op in rows:
            if op.state=="running":
                change(op,"paused","decision",checkpoint={"done":op.progress_done})
                child=Job.objects.get(operation_id=op.pk,attempt_id=op.attempt_set.get(outcome="running").pk)
                record(child,"waiting","decision",op=op)
    free=CAPACITY-sum(r.state in ("running","cancelling","pausing") for r in rows)
    for op in rows:
        if op.state not in ("queued","waiting") or op.reason=="unknown":
            continue
        if op.reason=="backoff" and jobs.now().timestamp()<op.checkpoint["due"]:
            continue
        if any(by_id[p].state!="completed" for p in links.get(op.pk,())):
            change(op,"waiting","dependency")
        elif held or free<=0:
            change(op,"waiting","decision" if held else "capacity")
        else:
            if real:
                evidence_run.begin(op, root)
            else:
                begin(op)
            free-=1
    if all(r.state in FINAL for r in rows):
        state="cancelled" if cancelling else "completed" if all(r.state=="completed" for r in rows) else "partial"
    elif real and any(r.state in ("running","pausing","cancelling") for r in rows):
        state=task.state if task.state in ("pausing","cancelling") else "running"
    elif any(r.reason=="unknown" for r in rows):
        state="waiting"
    elif task.state=="pausing":
        state="paused"
    elif failed and task.policy=="stop_remaining":
        state="failed"
    elif not held and any(r.state=="running" or r.reason=="backoff" for r in rows):
        state="running"
    else:
        state="waiting"
    if state!=task.state:
        from operations.inbox import task_notice
        bump(task,state=state)
        task_notice(task,f"{root.pk}:{root.last_seq+1}")
    status={"cancelled":"cancelled","completed":"done","partial":"done","failed":"failed","running":"queued"}
    active = state=="running" or (real and state in ("pausing","cancelling"))
    record(root,"queued" if active else status.get(state,"waiting"),state,delay=STEP if active else None)
