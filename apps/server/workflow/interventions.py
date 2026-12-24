"""API02 controls and read models. The sample endpoints never confirm a real task."""
from django.db.models import OuterRef, Subquery

from access.api.inputs import identifier, json_body, number
from access.mandates import found, readable, require, visible
from access.models import Assignment, Client, DecisionContext, Engagement, RequestRecord
from access.services import Denied, recorded_write, require_version
from evidence.custody import COPY
from . import jobs, sample
from .models import Attempt, Job, Operation, Task, WorkflowDecision

ACTIONS = {"taskAction":("pause","resume","cancel"), "operationAction":("cancel","skip","retry","reconcile")}
WRITES = {*ACTIONS,"startSample"}
READS = {"attempts","job","events","monitor"}


def authorized(request, live, engagement):
    case = found(visible(request.actor),pk=engagement)
    if identifier(request,"X-Period-ID") != getattr(case,"period",live.id):
        raise Denied("forbidden")
    return case


def get_task(actor, action, pk):
    lookup = {"operation__pk":pk} if action=="operationAction" else {"pk":pk}
    return found(Task.objects.filter(engagement__in=visible(actor)), **lookup)


def write(request, live, action, pk):
    """Serialize with handoffs before replay, then compare the exact task or row version."""
    actor = request.actor
    task = get_task(actor,action,pk)
    case = authorized(request,live,task.engagement_id)
    found(Client.objects.select_for_update(),pk=case.client_id)
    found(Engagement.objects.select_for_update(),pk=case.pk)
    case = authorized(request,live,case.pk)
    period = found(Assignment.objects.select_for_update(),pk=case.period,account=actor)
    task = found(Task.objects.select_for_update(),pk=task.pk)
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    key = identifier(request,"Idempotency-Key")
    body = json_body(request)
    starting = action=="startSample"
    if starting:
        require(body.keys()=={"scenario"} and body["scenario"] in ("normal","failure","unknown","transient"),"scenario")
    else:
        require(body.keys()=={"action","reason"} and body["action"] in ACTIONS[action],"action")
        reason = body["reason"]
        require(type(reason) is str and reason.strip() and len(reason)<=4000 and "\x00" not in reason
                and reason.encode("utf8","replace").decode()==reason,"reason")

    def apply():
        op = found(Operation.objects.select_for_update(),pk=pk,task=task) if action=="operationAction" else None
        require_version(op or task,version)
        record = RequestRecord.objects.get(actor=actor,action=action,period_key=period.pk,request_key=key)
        context = DecisionContext.objects.create(client_id=case.client_id,engagement=case,
            assignment=period,scope_version_id=case.scope_version_id,actor=actor,actor_role=actor.role,
            authorization_id=case.scope_version.authorization_id,action=action,decided_at=jobs.now())
        request.decision_context_id=context.pk
        if starting:
            result=sample.launch(task,case,context,record.pk,body["scenario"])
        else:
            require(task.state!="draft")
            result=found(Job.objects.select_for_update(),owner_type__in=sample.ROOTS,owner_ref=task.pk)
            rows=list(task.operation_set.order_by("position"))
            target=next((r for r in rows if op and r.id==op.id),None)
            WorkflowDecision.objects.create(task=task,operation=op,engagement=case,request=record,actor=actor,
                action=body["action"],reason=reason.strip(),authority=context,expected_version=version)
            sample.intervene(task,result,rows,target,body["action"],reason.strip(),record.pk)
        authorized(request,live,case.pk)
        return result

    result=recorded_write(request,period,action,key,version,body,Task if starting else Job,apply)
    if isinstance(result,Denied):
        return result
    request.target=result if starting else task
    return {"id":result.pk} if starting else {"job_id":result.pk,"state":"queued"}


def attempts(request,live,pk):
    op=found(Operation.objects.filter(engagement__in=visible(request.actor)),pk=pk)
    authorized(request,live,op.engagement_id)
    child=Job.objects.filter(attempt_id=OuterRef("pk"),owner_type__in=(sample.CHILD,"evidence.read"))
    rows=Attempt.objects.filter(operation=op).annotate(job_id=Subquery(child.values("id")[:1]))
    return rows, lambda item: dict(id=item.pk,number=item.number,previous_id=item.previous_id,
        started_at=item.started_at,ended_at=item.ended_at,outcome=item.outcome,reason=item.reason,job_id=item.job_id)


def read(request,live,action,pk):
    if action=="monitor":
        task=get_task(request.actor,action,pk)
        authorized(request,live,task.engagement_id)
        task=found(Task.objects.select_for_update(),pk=pk)
        root=found(Job.objects,owner_type__in=sample.ROOTS,owner_ref=task.pk)
        request.target=task
        links=sample.parents(task)
        rows=[]
        for op in task.operation_set.order_by("position"):
            rows.append(dict(id=op.pk,position=op.position,version=op.version,source=op.source,
                state=op.state,reason=op.reason,done=op.progress_done,total=op.progress_total,
                parents=sorted(links.get(op.pk,()))))
        decisions=[dict(id=d.pk,action=d.action,reason=d.reason,operation_id=d.operation_id,
                        at=d.created_at,actor=d.actor.display_name)
                   for d in task.workflowdecision_set.select_related("actor").order_by("-created_at")[:30]]
        return dict(id=task.pk,engagement_id=task.engagement_id,name=task.name,number=task.number,
            policy=task.policy,state=task.state,version=task.version,scenario=task.summary.get("sample","evidence"),
            rows=rows,job_id=root.pk,last_seq=root.last_seq,decisions=decisions,
            last_reason=root.jobevent_set.get(sequence=root.last_seq).data["reason_code"])
    cases = readable if request.actor.role=="reviewer" and action=="job" else visible
    job=found(Job.objects.select_for_update().filter(engagement_id__in=cases(request.actor),
              owner_type__in=(*sample.ROOTS,sample.CHILD,COPY,"evidence.read","report.word")),pk=pk)
    if job.owner_type=="report.word" and request.actor.role!="reviewer":
        raise Denied("forbidden")
    if job.owner_type=="report.word" and action=="job":
        case = found(readable(request.actor),pk=job.engagement_id)
        if identifier(request,"X-Period-ID")!=case.period:
            raise Denied("forbidden")
    else:
        authorized(request,live,job.engagement_id)
    request.target=job
    view=dict(id=job.pk,state=job.state,version=job.version,last_seq=job.last_seq)
    if action=="job":
        return view
    raw=request.GET.get("after","")
    after=0 if raw=="0" else number(raw,9007199254740991)
    events=list(job.jobevent_set.filter(sequence__gt=after).order_by("sequence")[:100])
    if after>job.last_seq or (after<job.last_seq and not events) or any(
            event.sequence!=i for i,event in enumerate(events,after+1)):
        return dict(mode="snapshot",through=job.last_seq,snapshot=view,events=[],has_more=False)
    through=after+len(events)
    return dict(mode="events",through=through,snapshot=None,has_more=through<job.last_seq,
        events=[event_frame(job,e) for e in events])


def event_frame(job,event):
    """One representation shared by REST recovery and live notifications."""
    return dict(event_id=event.pk, job_id=job.pk, sequence=event.sequence,
                contract_version=event.contract_version, category=event.category,
                occurred_at=event.occurred_at, correlation_id=job.effect_key,
                engagement_id=job.engagement_id, entity_id=job.owner_ref, data=event.data)
