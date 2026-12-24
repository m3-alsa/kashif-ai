"""Durable incident cycles and minimal, permission-scoped notifications."""
from datetime import timedelta

from django.db.models import CharField, Exists, OuterRef, Q
from django.db.models.functions import Cast, Substr
from django.utils import timezone

from access.api.inputs import identifier, json_body, number
from access.mandates import bump, found, require, visible
from access.models import Account, Assignment
from access.services import Denied, recorded_write, require_version
from .models import Alert, Notification


def deliver(assignment, kind, event):
    # Prefix by assignment, not just account. Returning staff start a new interval.
    Notification.objects.get_or_create(
        recipient_id=assignment.account_id, event_key=f"{assignment.pk}:{event}",
        defaults={"kind":kind, "object_ref":assignment.engagement_id})


def task_notice(task, event):
    """The scheduler already holds the directory lock and the task row."""
    if task.state not in ("waiting","failed","partial","completed","cancelled","paused"):
        return
    for period in Assignment.objects.filter(engagement_id=task.engagement_id,role="analyst",ends_at=None):
        deliver(period,("sample_" if "sample" in task.summary else "evidence_")+task.state,event)


def broker_cycle(component, status, stamp):
    """Caller holds the component lock. Repeated observations cannot open two cycles."""
    cause = "foundation.broker.unavailable"
    last = Alert.objects.filter(cause_key=cause).select_for_update().order_by("-cycle").first()
    if status=="ready":
        if last and not last.resolved_at and stamp>=last.opened_at:
            bump(last,resolved_at=stamp)
        return
    if status!="unavailable" or (last and last.resolved_at and stamp<=last.resolved_at):
        return
    if not last or last.resolved_at:
        last = Alert.objects.create(cause_key=cause,component=component,cycle=last.cycle+1 if last else 1,
                                    severity="critical",opened_at=stamp,reason_code="broker_unavailable")
    day = max(0,(stamp-last.opened_at)//timedelta(days=1))
    for recipient in Account.objects.filter(role="manager",is_active=True).values_list("id",flat=True):
        Notification.objects.get_or_create(recipient_id=recipient,event_key=f"{last.pk}:{day}",
            defaults={"alert":last,"kind":"broker_reminder" if day else "broker_unavailable"})


def inbox(actor):
    """Apply both eligibility and period before counting, paging, reading or replaying."""
    rows = Notification.objects.filter(recipient=actor)
    if actor.role=="manager":
        return rows.filter(Q(alert__isnull=False)|Q(kind__in=["risk_expired","risk_revoked"]))
    cases = visible(actor).filter(pk=OuterRef("object_ref")).annotate(
        period_text=Cast("period",output_field=CharField()))
    return rows.annotate(assigned=Substr("event_key",1,36)).filter(
        Exists(cases.filter(period_text=OuterRef("assigned"))), alert__isnull=True)


def notice(n):
    return dict(id=n.pk,kind=n.kind,alert_id=n.alert_id,created_at=n.created_at,read_at=n.read_at,
                version=n.version,object_ref=n.object_ref)


def alert(a):
    return dict(id=a.pk,cycle=a.cycle,severity=a.severity,opened_at=a.opened_at,
                acknowledged_at=a.acknowledged_at,resolved_at=a.resolved_at,version=a.version)


def write(request, live, action, pk):
    """Acknowledgement is an explicit manager decision. Reading never edits the alert."""
    body=json_body(request)
    version=number(request.headers.get("X-Expected-Version",""),9007199254740991)
    key=identifier(request,"Idempotency-Key")
    ack=action=="acknowledge"
    if ack:
        require(body.keys()=={"cycle"} and type(body["cycle"]) is int and 1<=body["cycle"]<=2147483647,"cycle")
        row=found(Alert.objects.select_for_update(),pk=pk)
    else:
        require(body.keys()=={"read"} and body["read"] is True,"read")
        row=found(inbox(request.actor).select_for_update(),pk=pk)

    def apply():
        require_version(row,version)
        if ack:
            require(row.cycle==body["cycle"] and not row.acknowledged_at and not row.resolved_at)
            return bump(row,acknowledged_by=request.actor,acknowledged_at=timezone.now())
        return row if row.read_at else bump(row,read_at=timezone.now())

    result=recorded_write(request,live,action,key,version,body,type(row),apply)
    if isinstance(result,Denied):
        return result
    request.target=result
    return alert(result) if ack else notice(result)
