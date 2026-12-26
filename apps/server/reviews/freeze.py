"""Capture one deterministic, JSON-safe view before the analyst signs off."""
from collections import defaultdict
from hashlib import sha256
import json

from django.core.serializers.json import DjangoJSONEncoder
from django.db.models import F, Q
from django.utils.timezone import now

from access.models import Assignment
from evidence.custody import vault
from evidence.models import Reading, Receipt
from findings.inventory import current, reported_services
from findings.models import Asset, AssetSource, RelationSource
from findings.queries import candidates, source_view
from knowledge.models import Enrichment
from workflow.models import Attempt, Operation, Task

from .inventory_labels import asset_names


def canonical(value):
    return json.dumps(value, cls=DjangoJSONEncoder, ensure_ascii=False, sort_keys=True, separators=(",",":"))


def digest(value):
    return sha256(canonical(value).encode()).hexdigest()


def issue(code, path, message):
    return dict(code=code, path=path, message=message)


def originals(case, ids):
    """Verify only cited originals. Unrelated evidence must not replace a missing citation."""
    store = vault()
    files = list(Receipt.objects.filter(engagement=case, pk__in=ids).order_by("number","pk"))
    if len(files)!=len(ids) or any(store.inspect("original",row.storage_key,row.sha256)[0]!="verified"
                                  for row in files):
        return [issue("missing_evidence","/evidence","Restore all cited originals and verify their fingerprints.")]
    return []


def capture_context(case, receipts):
    """Keep customer labels, observed dates and service identities stable after submission."""
    facts = current(AssetSource,case)
    rows = Asset.objects.filter(client_id=case.client_id,pk__in=facts.values("asset_id")).order_by("pk")
    inventory = {r.pk:dict(id=r.pk,name=r.display_name,services=[]) for r in rows}
    asset_labels = asset_names(inventory.values())
    names = {}
    services = reported_services(facts).filter(asset_id__in=inventory).order_by("pk")
    for service in services:
        label = f"{service.transport} / {service.port} · {service.reported_name or 'Unidentified'}"
        inventory[service.asset_id]["services"].append(label)
        names[str(service.pk)] = label
    links = current(RelationSource,case).filter(
        relation__from_asset_id__in=inventory,relation__to_asset_id__in=inventory
    ).values_list("relation__from_asset_id","relation__kind","relation__to_asset_id").distinct().order_by(
        "relation__from_asset_id","relation__kind","relation__to_asset_id")
    partial = Reading.objects.filter(engagement=case,state="partial",receipt__in=receipts,
        context__current_reading_id=F("pk")).order_by("pk")
    return dict(client=case.client.name,case=case.reference,
        period=f"{case.starts_at.date()} – {case.ends_at.date()}",inventory=list(inventory.values()),
        service_names=names,links=[[asset_labels[a],kind,asset_labels[b]] for a,kind,b in links],
        partial=[f"{r.source} · {r.independent_reason or 'Partial coverage'}" for r in partial],
        observed={str(key):value for key,value in receipts.values_list("pk","batch__observed_at")})


def capture(case, draft):
    """Order every collection explicitly so an unchanged preview survives another request."""
    problems = []
    instant = now()
    reviewer = Assignment.objects.filter(engagement=case, role="reviewer", account__is_active=True,
        account__role="reviewer", starts_at__lte=instant).filter(
        Q(ends_at=None)|Q(ends_at__gt=instant)).select_related("account").first()
    if not reviewer or reviewer.account_id==draft.editor_id:
        problems.append(issue("reviewer","/assignments","An independent active reviewer is required."))
    ids = draft.body["items"]
    rows, facts = candidates(case,{})
    chosen = {str(row.pk):row for row in rows.filter(pk__in=ids)}
    if not ids or len(chosen)!=len(ids):
        problems.append(issue("selection","/items","Select current findings with applied evidence."))
    latest = {str(r.finding_id):r for r in Enrichment.objects.filter(authority__engagement=case,
        finding_id__in=ids).select_related("revision").order_by("finding_id","-created_at","-pk").distinct("finding_id")}
    attempts = dict(Attempt.objects.filter(engagement=case).values_list("pk","number"))
    groups = defaultdict(list)
    cited = set()
    for fact in facts.filter(owner__in=ids).select_related("observation__reading__job").order_by(
            "batch_id","observation_id","field","pk"):
        fact.attempt_number = attempts.get(fact.observation.reading.job.attempt_id)
        groups[str(fact.owner),fact.occurrence_id].append(source_view(fact))
        cited.add(fact.observation.reading.receipt_id)
    items = []
    positions = {key:index for index,key in enumerate(ids)}
    for (owner, occurrence), evidence in sorted(groups.items(),key=lambda pair:(positions[pair[0][0]],str(pair[0][1]))):
        if owner not in chosen:
            continue
        row, link = chosen[owner], latest.get(owner)
        values = dict(finding_id=owner,version=row.version,verdict=row.verdict,severity=row.reported or "unknown",
                      priority=row.priority,criticality=row.importance,asset_id=row.asset_id,service_id=row.service_id)
        if link:
            values.update(reference=link.revision.external_key,reference_version=link.revision.revision,
                          revision_id=link.revision_id, enrichment_id=link.pk, rule=link.policy_release)
        items.append(dict(occurrence_id=occurrence, title=row.display_title or row.title,
                          values=values, evidence=evidence))
    problems.extend(originals(case,cited))
    scope = case.scope_version
    receipts = Receipt.objects.filter(engagement=case,pk__in=cited).order_by("number","pk")
    assets = current(AssetSource,case)
    projection = dict(engagement=case.pk, version=case.version, dictionary=case.dictionary_version_id,
        scope=dict(id=scope.pk,limits=scope.limits["items"],exclusions=scope.exclusions["items"],authorization=scope.authorization_id),
        reviewer=reviewer.account.display_name if reviewer else "", reviewer_period=reviewer.pk if reviewer else None,
        reviewer_id=reviewer.account_id if reviewer else None, analyst=draft.editor_id, assignment=draft.body["period"],
        draft_version=draft.version, summary=draft.body["summary"], gaps=draft.body["gaps"],
        receipts=list(receipts.values("id","number","original_name","sha256","size_bytes")),
        tasks=list(Task.objects.filter(engagement=case).order_by("number").values("id","number","name","state","created_at")),
        operations=list(Operation.objects.filter(engagement=case).order_by("task_id","position").values(
            "id","task_id","position","source","state","reason","created_at")),
        attempts=list(Attempt.objects.filter(engagement=case).order_by("operation_id","number").values(
            "id","operation_id","number","outcome","started_at","ended_at")),
        assets=assets.values("asset_id").distinct().count(),
        services=assets.exclude(service_id=None).values("service_id").distinct().count(),
        relations=current(RelationSource,case).values("relation_id").distinct().count(),
        findings=len(chosen), occurrences=len(items))
    projection['report_context'] = capture_context(case, receipts)
    return json.loads(canonical(projection)), json.loads(canonical(items)), problems
