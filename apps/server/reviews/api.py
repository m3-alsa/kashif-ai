"""Versioned analyst work and immutable reviewer reads within the current mandate."""
from datetime import timedelta

from django.core import signing
from django.db.models import Case, F, Value, When
from django.utils.timezone import now
from rest_framework import serializers

from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, readable, require, visible
from access.models import Assignment, DecisionContext
from access.services import Denied, recorded_write, require_version
from findings.queries import candidates
from .freeze import capture, digest, originals
from . import decision
from .models import ReportCorrection, DraftVersion, ReviewDecision, Snapshot, SnapshotItem, WorkingDraft

WRITES = {"review","saveDraft","submitDraft"}
PAGES = {"submissions","snapshotItems"}
READS = {"decision","draft","preview","submission"}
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
    archive_read = request.actor.role=="reviewer" and action in {"submissions","submission","snapshotItems"}
    cases = readable(request.actor) if archive_read else visible(request.actor)
    if action in {"submission","snapshotItems","decision","review"}:
        case = found(cases, draftversion__id=pk)
    else:
        case = found(cases, pk=pk)
    if case.status=="closed" and archive_read:
        # Grant only the accepted snapshot referenced by the open correction.
        pending = found(ReportCorrection.objects.all(),report__engagement=case,state="pending")
        case.correction_snapshot_id = pending.report.decision.snapshot_id
        if action!="submissions":
            found(Snapshot.objects.all(),pk=case.correction_snapshot_id,draft_id=pk)
    period = getattr(case,"period",live.pk)
    if identifier(request,"X-Period-ID")!=period:
        raise Denied("forbidden")
    request.target = case
    return case, period


def reviewer_assignment(actor,period):
    if actor.role!="reviewer" or not visible(actor).filter(period=period).exists():
        raise Denied("forbidden")
    return found(Assignment.objects.all(),pk=period,account=actor)


def draft_view(row):
    return dict(id=row.pk, version=row.version, **{k:row.body[k] for k in ("summary","items","gaps")})


def version_view(row):
    return dict(id=row.pk, number=row.number, snapshot_id=row.snapshot_id, sha256=row.fingerprint,
                submitted_at=row.submitted_at, state=row.state)


def item_view(item):
    return dict(item_id=item.pk, occurrence_id=item.occurrence_id, title=item.values_copy["title"],
                evidence=item.sources["evidence"], values=[dict(key=k,value=str(v))
                for k,v in item.values_copy["values"].items() if v is not None])


def submitted(case):
    return DraftVersion.objects.filter(engagement=case).annotate(
        snapshot_id=F("snapshot__id"),fingerprint=F("snapshot__sha256"),
        state=Case(When(reviewdecision__accepted=True, then=Value("accepted")),
                   When(reviewdecision__accepted=False, then=Value("returned")),default=Value("submitted")))


def editable(case):
    """A return opens a new edit without changing any submitted version."""
    last = submitted(case).order_by("-number").first()
    require(not last or last.state=="returned")
    return last


def prepare(case, row, last):
    header, items, issues = capture(case,row)
    header["previous_id"] = str(last.pk) if last else None
    if last and row.version<=Snapshot.objects.get(draft=last).frozen["draft_version"]:
        issues.append(dict(code="correction",path="/draft",message="Save a correction before resubmitting."))
    return header, items, issues


def listing(request, live, action, pk):
    case, period = context(request,live,action,pk)
    if action=="submissions":
        versions = submitted(case)
        if hasattr(case,"correction_snapshot_id"):
            versions = versions.filter(snapshot_id=case.correction_snapshot_id)
        return versions, version_view, str(period)
    rows = SnapshotItem.objects.filter(engagement=case,snapshot__draft_id=pk)
    return rows, item_view, str(period)


def working(case, actor, period):
    return found(WorkingDraft.objects.filter(engagement=case,editor=actor),body__period=str(period))


def read(request, live, action, pk):
    case, period = context(request,live,action,pk)
    if action=="decision":
        return decision.view(found(ReviewDecision.objects.all(),draft_id=pk,engagement=case))
    if action=="submission":
        version = submitted(case).get(pk=pk)
        snapshot = found(Snapshot.objects.all(),draft_id=pk,engagement=case)
        header = snapshot.frozen
        problems = originals(case,{r["id"] for r in header["receipts"]})
        return dict(submission=version_view(version),summary=header["summary"],
                    gaps=header["gaps"],blockers=problems,can_accept=version.state=="submitted" and not problems and request.actor.role=="reviewer",
                    overview=overview(header))
    row = working(case,request.actor,period)
    if action=="draft":
        return draft_view(row)
    header, items, issues = prepare(case,row,editable(case))
    token = signing.dumps(digest([header,items]),salt=PREVIEW_SALT)
    return dict(preview_id=token,version=row.version,issues=issues,expires_at=now()+timedelta(seconds=TTL),
                overview=overview(header), selected=[dict(id=key,title=value["title"],
                    verdict=value["values"]["verdict"],severity=value["values"]["severity"])
                    for key,value in {item["values"]["finding_id"]:item for item in items}.items()])


def overview(header):
    return {name:header[name] for name in (
        "reviewer","receipts","tasks","operations","attempts","assets","services","relations","findings","occurrences","scope")}


def save(case,actor,period,version,data):
    editable(case)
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
    last = editable(case)
    try:
        expected = signing.loads(data["preview_id"],salt=PREVIEW_SALT,max_age=TTL)
    except signing.BadSignature:
        raise Denied("invalid_transition",409) from None
    header, items, issues = prepare(case,row,last)
    require(not issues and digest([header,items])==expected)
    # Reauthorize after reading files. Expiration during preflight must block publication.
    require(visible(request.actor).filter(pk=case.pk,period=assignment.pk).exists())
    stamp = now()
    authority = DecisionContext.objects.create(client=case.client,engagement=case,assignment=assignment,
        scope_version_id=case.scope_version_id,authorization_id=case.scope_version.authorization_id,
        actor=request.actor,actor_role=request.actor.role,action="submitDraft",decided_at=stamp)
    request.decision_context_id = authority.pk
    draft = DraftVersion.objects.create(engagement=case,number=last.number+1 if last else 1,
        previous=last,submitted_by=request.actor,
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
    reviewing = action=="review"
    data = decision.parse(request) if reviewing else payload(request,action,DraftInput if saving else Submit)
    model = ReviewDecision if reviewing else WorkingDraft if saving else DraftVersion

    def apply():
        if reviewing:
            return decision.decide(request,case,assignment,pk,version,data)
        if saving:
            return save(case,request.actor,period,version,data)
        return submit(request,case,assignment,version,data)

    result = recorded_write(request,assignment,action,key,version,data,model,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    if reviewing:
        return decision.view(result)
    if saving:
        require(result.body["period"]==str(period))
        return draft_view(result)
    return version_view(submitted(case).get(pk=result.pk))
