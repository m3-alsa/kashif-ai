"""Review-only suggestions. Only an explicit human choice can change report text."""
from uuid import uuid4

from django.utils.timezone import now
from rest_framework import serializers

from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require, visible
from access.models import Assignment, DecisionContext, RequestRecord
from access.services import Denied, recorded_write, require_version
from evidence.custody import event
from operations.models import HealthMeasurement
from operations.registry import measured, stale
from workflow.models import Job

from . import local_model
from .freeze import digest
from .models import (Recommendation, Report, ReportVersion, SnapshotItem,
                     SuggestionItem, SuggestionRequest)

PAGES = {"suggestions","suggestionItems"}
WRITES = {"suggest","cancelSuggestion","chooseSuggestion"}
OPEN = ("queued","working")
CODE = "assistant.local"


class Selection(serializers.Serializer):
    snapshot_id = serializers.UUIDField()
    items = serializers.ListField(child=serializers.UUIDField(),min_length=1,max_length=local_model.MAX_ITEMS)


class Choice(serializers.Serializer):
    choice = serializers.ChoiceField(choices=["kept","edited","rejected"])
    body = serializers.CharField(required=False,max_length=4000)
    report_version = serializers.IntegerField(min_value=1,max_value=9007199254740991)


class Reason(serializers.Serializer):
    reason = serializers.CharField(max_length=1000)


def status():
    """Read a cached measurement for this exact configuration, without calling the model."""
    row = measured().get(code=CODE)
    ready = row.active and row.last_state=="ready" and not stale(row) and HealthMeasurement.objects.filter(
        component=row,measured_at=row.last_time,metrics__version=row.version).exists()
    return dict(enabled=row.active,ready=ready,model_release=row.release)


def context(request,action,pk):
    lookup = {"suggest":"report__decision_id","suggestions":"report__decision_id",
              "chooseSuggestion":"suggestionrequest__suggestionitem__pk"}.get(action,"suggestionrequest__pk")
    case = found(visible(request.actor),**{lookup:pk})
    if case.period!=identifier(request,"X-Period-ID"):
        raise Denied("forbidden")
    request.target = case
    return case


def summary(row):
    return dict(id=row.pk,state=row.state,model_release=row.model_release,version=row.version,job_id=row.job_id)


def project(row):
    return dict(id=row.pk,item_id=row.item_id,choice=row.choice,version=row.version,proposal=row.proposal)


def listing(request,action,pk):
    case = context(request,action,pk)
    if action=="suggestions":
        return SuggestionRequest.objects.filter(decision_id=pk,engagement=case),summary,str(case.period)
    rows = SuggestionItem.objects.filter(request_id=pk,request__engagement=case,request__state="succeeded")
    return rows,project,str(case.period)


def editable(decision):
    report = found(Report.objects.select_for_update(),decision_id=decision)
    require(not ReportVersion.objects.filter(report=report).exists())
    require(not Job.objects.filter(owner_type="report.word",owner_ref=report.pk,state="queued").exists())
    return report


def inputs(items):
    return [local_model.item("F"+str(i),item.values_copy) for i,item in enumerate(items,1)]


def fingerprint(snapshot,items,component):
    return digest([snapshot.sha256,local_model.PROMPT,component.release,component.version,
                   [str(i.pk) for i in items],inputs(items)])


def enqueue(request,case,pk,key,data):
    report = editable(pk)
    snapshot = report.decision.snapshot
    require(snapshot.pk==data["snapshot_id"])
    items = list(SnapshotItem.objects.filter(snapshot=snapshot,pk__in=data["items"]).order_by("ordinal"))
    require(len(items)==len(data["items"]),"items")
    require(not SuggestionRequest.objects.filter(decision_id=pk,state__in=(*OPEN,"succeeded")).exists())
    component = measured().get(code=CODE)
    require(status()["ready"])
    actor = request.actor
    authority = DecisionContext.objects.create(client_id=case.client_id,engagement=case,assignment_id=case.period,
        actor=actor,actor_role=actor.role,action="suggest",scope_version_id=case.scope_version_id,
        authorization_id=case.scope_version.authorization_id,decided_at=now())
    request.decision_context_id = authority.pk
    record = RequestRecord.objects.get(actor=actor,period_key=case.period,action="suggest",request_key=key)
    job = Job.objects.create(owner_type="report.suggest",owner_ref=uuid4(),engagement_id=case.pk,queue="assistance",
                             effect_key=uuid4(),request_id=record.pk)
    row = SuggestionRequest.objects.create(id=job.owner_ref,decision_id=pk,engagement=case,snapshot=snapshot,
        authority=authority,job=job,model_release=component.release,context_digest=fingerprint(snapshot,items,component))
    SuggestionItem.objects.bulk_create([SuggestionItem(request=row,snapshot=snapshot,item=i) for i in items])
    event(job,"queued","suggestion_requested")
    return row


def finish(row,state,reason=None):
    bump(row,state=state,ended_at=now(),reason=reason)
    event(row.job,{"succeeded":"done","cancelled":"cancelled"}.get(state,"failed"),"suggestion_"+state)
    return row


def choose(actor,case,pk,version,data):
    row = found(SuggestionItem.objects.select_for_update(of=("self",)).select_related("request"),
                pk=pk,request__engagement=case,request__state="succeeded")
    require_version(row,version)
    require(row.choice=="pending")
    report = editable(row.request.decision_id)
    require_version(report,data["report_version"])
    choice = data["choice"]
    require((choice=="edited")==("body" in data),"body")
    if choice!="rejected":
        text = data.get("body",row.proposal)
        require(all(c.isprintable() or c in "\n\t\r" for c in text),"body")
        work = dict(report.working_text or {})
        keys = work.get("recommendations",[])
        old = {str(k) for k in Recommendation.objects.filter(pk__in=keys,item_id=row.item_id).values_list("pk",flat=True)}
        keys = [k for k in keys if k not in old]
        require(len(keys)<500,"body")
        note = Recommendation.objects.create(item_id=row.item_id,decision_id=report.decision_id,engagement=case,
            snapshot_id=row.snapshot_id,author=actor,body=text,provenance="assisted")
        work["recommendations"] = [*keys,str(note.pk)]
        work["sources"] = {k:v for k,v in work.get("sources",{}).items() if k in keys}
        work["sources"][str(note.pk)] = str(row.pk)
        bump(report,editor=actor,working_text=work,updated_at=now())
    return bump(row,choice=choice,reviewer=actor,decided_at=now())


def write(request,action,pk):
    case = context(request,action,pk)
    assignment = found(Assignment.objects.all(),pk=case.period,account=request.actor,engagement=case)
    key = identifier(request,"Idempotency-Key")
    version = None if action=="suggest" else number(request.headers.get("X-Expected-Version",""),9007199254740991)
    data = payload(request,action,{"suggest":Selection,"cancelSuggestion":Reason,"chooseSuggestion":Choice}[action])

    def apply():
        if action=="suggest":
            return enqueue(request,case,pk,key,data)
        if action=="chooseSuggestion":
            return choose(request.actor,case,pk,version,data)
        row = found(SuggestionRequest.objects.select_for_update(),pk=pk,engagement=case)
        require_version(row,version)
        require(row.state in OPEN)
        return finish(row,"cancelled",data["reason"])

    model = SuggestionItem if action=="chooseSuggestion" else SuggestionRequest
    result = recorded_write(request,assignment,action,key,version,data,model,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    if action=="suggest":
        return dict(job_id=result.job_id,state="queued",request_id=result.pk)
    return project(result) if action=="chooseSuggestion" else summary(result)
