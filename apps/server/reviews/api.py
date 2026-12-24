"""Versioned analyst work and immutable reviewer reads within the current mandate."""
from datetime import timedelta

from django.core import signing
from django.db.models import F
from django.utils.timezone import now
from rest_framework import serializers

from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require, visible
from access.models import Assignment, DecisionContext
from access.services import Denied, recorded_write, require_version
from findings.queries import candidates
from .freeze import capture, digest, originals
from .models import DraftVersion, Snapshot, SnapshotItem, WorkingDraft

WRITES = {"saveDraft","submitDraft"}
PAGES = {"submissions","snapshotItems"}
READS = {"draft","preview","submission"}
PREVIEW_SALT = "reviews.preview.v1"
TTL = 600


class DraftInput(serializers.Serializer):
    summary = serializers.CharField(max_length=4000)
    items = serializers.ListField(child=serializers.UUIDField())
    gaps = serializers.ListField(child=serializers.CharField(max_length=4000))


class Submit(serializers.Serializer):
    preview_id = serializers.CharField(max_length=512)


def context(request, live, action, pk):
    """Resolve the case from an immutable draft when the URL addresses a submission."""
    cases = visible(request.actor)
    if action in {"submission","snapshotItems"}:
        case = found(cases, draftversion__id=pk)
    else:
        case = found(cases, pk=pk)
    period = getattr(case,"period",live.pk)
    if identifier(request,"X-Period-ID")!=period:
        raise Denied("forbidden")
    request.target = case
    return case, period


def draft_view(row):
    return dict(id=row.pk, version=row.version, **{k:row.body[k] for k in ("summary","items","gaps")})


def version_view(row):
    return dict(id=row.pk, number=row.number, snapshot_id=row.snapshot_id, sha256=row.fingerprint,
                submitted_at=row.submitted_at, state="submitted")


def item_view(item):
    return dict(item_id=item.pk, occurrence_id=item.occurrence_id, title=item.values_copy["title"],
                evidence=item.sources["evidence"], values=[dict(key=k,value=str(v))
                for k,v in item.values_copy["values"].items() if v is not None])


def submitted(case):
    return DraftVersion.objects.filter(engagement=case).annotate(
        snapshot_id=F("snapshot__id"),fingerprint=F("snapshot__sha256"))


def listing(request, live, action, pk):
    case, period = context(request,live,action,pk)
    if action=="submissions":
        return submitted(case), version_view, str(period)
    rows = SnapshotItem.objects.filter(engagement=case,snapshot__draft_id=pk)
    return rows, item_view, str(period)


def working(case, actor, period):
    return found(WorkingDraft.objects.filter(engagement=case,editor=actor),body__period=str(period))


def read(request, live, action, pk):
    case, period = context(request,live,action,pk)
    if action=="submission":
        snapshot = found(Snapshot.objects.all(),draft_id=pk,engagement=case)
        header = snapshot.frozen
        problems = originals(case,{r["id"] for r in header["receipts"]})
        return dict(submission=version_view(submitted(case).get(pk=pk)),summary=header["summary"],
                    gaps=header["gaps"],blockers=problems,can_accept=not problems and request.actor.role=="reviewer",
                    overview=overview(header))
    row = working(case,request.actor,period)
    if action=="draft":
        return draft_view(row)
    header, items, issues = capture(case,row)
    token = signing.dumps(digest([header,items]),salt=PREVIEW_SALT)
    return dict(preview_id=token,version=row.version,issues=issues,expires_at=now()+timedelta(seconds=TTL),
                overview=overview(header), selected=[dict(id=key,title=value["title"],
                    verdict=value["values"]["verdict"],severity=value["values"]["severity"])
                    for key,value in {item["values"]["finding_id"]:item for item in items}.items()])


def overview(header):
    return {name:header[name] for name in (
        "reviewer","receipts","tasks","operations","attempts","assets","services","relations","findings","occurrences","scope")}


def save(case,actor,period,version,data):
    row = WorkingDraft.objects.select_for_update().filter(engagement=case).first()
    own = row and row.editor_id==actor.pk and row.body["period"]==str(period)
    if own:
        require_version(row,version)
    else:
        require(version==0)
    ids = data["items"]
    current,_ = candidates(case,{})
    require(len(set(ids))==len(ids) and current.filter(pk__in=ids).count()==len(ids),"items")
    body = dict(data,items=[str(pk) for pk in ids],period=str(period))
    if row:
        return bump(row,editor=actor,body=body,updated_at=now())
    return WorkingDraft.objects.create(engagement=case,editor=actor,body=body,updated_at=now())


def submit(request, case, assignment, version, data):
    row = working(case,request.actor,assignment.pk)
    require_version(row,version)
    require(not DraftVersion.objects.filter(engagement=case).exists())
    try:
        expected = signing.loads(data["preview_id"],salt=PREVIEW_SALT,max_age=TTL)
    except signing.BadSignature:
        raise Denied("invalid_transition",409) from None
    header, items, issues = capture(case,row)
    require(not issues and digest([header,items])==expected)
    # Reauthorize after reading files. Expiration during preflight must block publication.
    require(visible(request.actor).filter(pk=case.pk,period=assignment.pk).exists())
    stamp = now()
    authority = DecisionContext.objects.create(client=case.client,engagement=case,assignment=assignment,
        scope_version_id=case.scope_version_id,authorization_id=case.scope_version.authorization_id,
        actor=request.actor,actor_role=request.actor.role,action="submitDraft",decided_at=stamp)
    request.decision_context_id = authority.pk
    draft = DraftVersion.objects.create(engagement=case,number=1,submitted_by=request.actor,
        authority=authority,submitted_at=stamp,summary={"text":header["summary"]})
    snapshot = Snapshot.objects.create(engagement=case,draft=draft,frozen=header,contract_version=1,sha256=expected)
    SnapshotItem.objects.bulk_create([SnapshotItem(snapshot=snapshot,engagement=case,
        occurrence_id=item["occurrence_id"],ordinal=i,values_copy=dict(title=item["title"],values=item["values"]),
        sources=dict(evidence=item["evidence"])) for i,item in enumerate(items,1)],batch_size=100)
    return draft


def write(request, live, action, pk):
    case, period = context(request,live,action,pk)
    assignment = found(Assignment.objects.all(),pk=period,account=request.actor,engagement=case)
    key = identifier(request,"Idempotency-Key")
    saving = action=="saveDraft"
    raw = request.headers.get("X-Expected-Version","")
    version = 0 if saving and raw=="0" else number(raw,9007199254740991)
    data = payload(request,action,DraftInput if saving else Submit)

    def apply():
        if saving:
            return save(case,request.actor,period,version,data)
        return submit(request,case,assignment,version,data)

    result = recorded_write(request,assignment,action,key,version,data,WorkingDraft if saving else DraftVersion,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    if saving:
        require(result.body["period"]==str(period))
        return draft_view(result)
    return version_view(submitted(case).get(pk=result.pk))
