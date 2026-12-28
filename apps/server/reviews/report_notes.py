"""Reviewer-only events. Never include this relation in editorial or publication payloads."""
from rest_framework import serializers

from access.api.inputs import identifier, number, payload
from access.mandates import found, require
from access.models import Assignment
from access.services import Denied, recorded_write, require_version
from .document import legacy
from .models import Report, ReportCorrection, ReportReview, ReportVersion
from .reports import authorized, context


class NoteInput(serializers.Serializer):
    action = serializers.ChoiceField(choices=["comment","resolve","keep_local","load_latest"])
    section_id = serializers.CharField(required=False,max_length=64)
    parent_id = serializers.UUIDField(required=False)
    body = serializers.CharField(required=False,max_length=2000)


def project(entry):
    return dict(id=entry.pk,author=entry.author.display_name,created_at=entry.created_at,
                action=entry.action,report_version=entry.report_version,parent_id=entry.parent_id,
                **(dict(section_id=entry.section_id,body=entry.body) if entry.section_id else {}))


def history(case,report_id):
    if not authorized(case):
        raise Denied("forbidden")
    return ReportReview.objects.filter(report_id=report_id,report__engagement=case).select_related("author")


def write_note(request,live,pk):
    case,period = context(request,live,"editor",pk)
    if not authorized(case):
        raise Denied("forbidden")
    assignment = found(Assignment.objects.all(),pk=period,account=request.actor,engagement=case)
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    key = identifier(request,"Idempotency-Key")
    data = payload(request,"reviewReport",NoteInput)
    action = data["action"]
    required = {"comment":{"section_id","body"},"resolve":{"parent_id","body"}}
    require(set(data)-{"action"}==required.get(action,set()),"action")

    def append():
        row = found(Report.objects.select_for_update(),pk=pk,engagement=case)
        require_version(row,version)
        pending = ReportCorrection.objects.filter(report=row,state="pending").first()
        require(pending or not ReportVersion.objects.filter(report=row,replaced_at=None).exists())
        section = data.get("section_id","")
        parent = None
        if action=="comment":
            work = (pending.draft if pending else row.working_text) or {}
            doc = work.get("document") or legacy(row.decision.snapshot_id)
            require(any(s["id"]==section for s in doc["sections"]),"section_id")
        elif action=="resolve":
            parent = found(ReportReview.objects.all(),report=row,pk=data["parent_id"],action="comment")
            require(not ReportReview.objects.filter(parent=parent).exists())
            section = parent.section_id
        return ReportReview.objects.create(report=row,report_version=version,author=request.actor,
            action=action,parent=parent,section_id=section,body=data.get("body",""))

    result = recorded_write(request,assignment,"reviewReport",key,version,data,ReportReview,append)
    if isinstance(result,Denied):
        return result
    request.target = result
    return project(result)
