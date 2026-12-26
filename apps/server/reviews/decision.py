"""Review is a single transaction against the exact submitted snapshot."""
from uuid import UUID

from django.utils.timezone import now

from access.api.inputs import json_body
from access.mandates import found, require, visible
from access.models import DecisionContext
from access.services import Denied

from .freeze import originals
from .models import DraftVersion, Report, ReviewDecision, ReviewNote, Snapshot, SnapshotItem


def text(value, field):
    require(isinstance(value,str) and 0<len(value.strip())<=4000 and "\0" not in value, field)
    try:
        value.encode("utf-8")
    except UnicodeError:
        raise Denied("invalid",422,field=field) from None
    return value.strip()


def parse(request):
    body = json_body(request)
    require(set(body)<={"snapshot_id","accepted","reason","notes"} and type(body.get("accepted")) is bool,"accepted")
    notes = body.get("notes",[])
    require(type(notes) is list and len(notes)<=500,"notes")
    if body["accepted"]:
        require(not notes and "reason" not in body,"notes")
    else:
        body["reason"] = text(body.get("reason"),"reason")
    try:
        body["snapshot_id"] = UUID(str(body.get("snapshot_id")))
        for note in notes:
            require(isinstance(note,dict) and set(note)=={"item_id","body"},"notes")
            note["item_id"] = UUID(str(note["item_id"]))
            note["body"] = text(note["body"],"notes")
    except ValueError:
        raise Denied("invalid",422) from None
    return body


def view(row):
    report = Report.objects.filter(decision=row).first() if row.accepted else None
    notes = ReviewNote.objects.filter(decision=row).order_by("created_at","pk")
    return dict(id=row.pk, accepted=row.accepted, reason=row.reason, report_id=report.pk if report else None,
                report_reference=report.reference if report else None, decided_at=row.decided_at,
                notes=list(notes.values("item_id","body")))


def decide(request, case, assignment, pk, number, body):
    # Write permissions are checked again after integrity verification under the draft lock.
    draft = found(DraftVersion.objects.select_for_update(),pk=pk,engagement=case)
    require(draft.number==number and draft.submitted_by_id!=request.actor.pk)
    require(not ReviewDecision.objects.filter(draft=draft).exists())
    snapshot = found(Snapshot.objects.select_for_update(),draft=draft,engagement=case)
    require(snapshot.pk==body["snapshot_id"])
    ids = {note["item_id"] for note in body.get("notes",[])}
    require(SnapshotItem.objects.filter(snapshot=snapshot,pk__in=ids).count()==len(ids),"notes")
    if body["accepted"]:
        require(not originals(case,{r["id"] for r in snapshot.frozen["receipts"]}))
    require(visible(request.actor).filter(pk=case.pk,period=assignment.pk).exists())
    instant = now()
    context = DecisionContext.objects.create(client=case.client,engagement=case,assignment=assignment,
        scope_version_id=case.scope_version_id,authorization_id=case.scope_version.authorization_id,
        actor=request.actor,actor_role=request.actor.role,action="review",decided_at=instant)
    request.decision_context_id = context.pk
    result = ReviewDecision.objects.create(draft=draft,engagement=case,snapshot=snapshot,authority=context,
        reviewer=request.actor,accepted=body["accepted"],reason=body.get("reason"),decided_at=instant)
    if result.accepted:
        Report.objects.create(decision=result,engagement=case,reference="KAI-"+draft.pk.hex.upper(),
                              editor=request.actor,updated_at=instant)
    else:
        ReviewNote.objects.bulk_create([ReviewNote(decision=result,snapshot=snapshot,**note) for note in body.get("notes",[])])
    return result
