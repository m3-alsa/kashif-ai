"""Capture one deterministic, JSON-safe view before the analyst signs off."""
from collections import defaultdict
from hashlib import sha256
import json

from django.core.serializers.json import DjangoJSONEncoder
from django.db.models import F, OuterRef, Q, Subquery
from django.utils.timezone import now

from access.models import Assignment
from evidence.custody import vault
from evidence.models import Reading, Receipt
from findings.inventory import active_relations, current, reported_services
from findings.models import Asset, AssetSource
from findings.queries import candidates, source_view
from findings.service_links import approved, grouped_endpoints
from knowledge.models import Enrichment
from workflow.models import Attempt, Operation, Task

from .inventory_labels import asset_names
from .report_limits import (MAX_CITATIONS, MAX_OCCURRENCES, QUERY_CHUNK_SIZE,
                            ReportBudget, ReportLimitError, limit_issue)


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


def report_rows(rows, budget, nodes=64):
    """Materialize bounded report rows without populating Django's queryset cache."""
    result = []
    for row in rows.iterator(chunk_size=QUERY_CHUNK_SIZE):
        budget.add_nodes(nodes)
        budget.add_payload(row)
        result.append(row)
    return result


def empty_context():
    return dict(client="", case="", period="", inventory=[], service_names={}, links=[],
                partial=[], observed={})


def capture_context(case, receipts, budget, grouped=()):
    """Keep customer labels, observed dates and service identities stable after submission."""
    facts = current(AssetSource,case)
    rows = Asset.objects.filter(client_id=case.client_id,pk__in=facts.values("asset_id")).exclude(pk__in=grouped).order_by("pk")
    inventory = {}
    for row in rows.iterator(chunk_size=QUERY_CHUNK_SIZE):
        item = dict(id=row.pk,name=row.display_name,services=[])
        budget.add_nodes(64)
        budget.add_payload(item)
        inventory[row.pk] = item
    asset_labels = asset_names(inventory.values())
    names = {}
    services = reported_services(facts).filter(asset_id__in=inventory).order_by("pk")
    for service in services.iterator(chunk_size=QUERY_CHUNK_SIZE):
        label = f"{service.transport} / {service.port} · {service.reported_name or 'Unidentified'}"
        budget.add_nodes(8)
        budget.add_payload(label)
        inventory[service.asset_id]["services"].append(label)
        names[str(service.pk)] = label
    # Inventory is independent context, not a second vulnerability assertion.
    # One source per reported host/open service is sufficient to locate its XML element.
    locations = facts.filter(observation__reading__source="nmap").filter(
        Q(observation__kind="host", field="address") | Q(service_id__isnull=False, field="port")
    ).order_by("asset_id","observation__ordinal","pk").values_list(
        "asset_id","observation__reading__receipt_id","observation__locator")
    for asset_id, receipt_id, locator in locations.iterator(chunk_size=QUERY_CHUNK_SIZE):
        source = dict(receipt_id=receipt_id, locator=locator["path"])
        budget.add_citations(1)
        budget.add_payload(source)
        inventory[asset_id].setdefault("sources", []).append(source)
    links = active_relations(case).filter(
        relation__from_asset_id__in=inventory,relation__to_asset_id__in=inventory
    ).values_list("relation__from_asset_id","relation__kind","relation__to_asset_id").distinct().order_by(
        "relation__from_asset_id","relation__kind","relation__to_asset_id")
    links = report_rows(links, budget)
    links = [[asset_labels[a],kind,asset_labels[b]] for a,kind,b in links]
    partial_rows = Reading.objects.filter(engagement=case,state="partial",receipt__in=receipts,
        context__current_reading_id=F("pk")).order_by("pk")
    partial = []
    for row in partial_rows.iterator(chunk_size=QUERY_CHUNK_SIZE):
        value = f"{row.source} · {row.independent_reason or 'Partial coverage'}"
        budget.add_nodes(64)
        budget.add_payload(value)
        partial.append(value)
    observed, methodology = {}, {}
    for key,value,origin in receipts.values_list("pk","batch__observed_at","batch__origin").iterator(
            chunk_size=QUERY_CHUNK_SIZE):
        budget.add_payload((key,value,str(key),origin))
        observed[str(key)] = value
        methodology[str(key)] = origin
    result = dict(client=case.client.name,case=case.reference,
        period=f"{case.starts_at.date()} – {case.ends_at.date()}",inventory=list(inventory.values()),
        service_names=names,links=links,partial=partial,
        observed=observed,methodology=methodology)
    budget.add_payload({key:result[key] for key in ("client","case","period")})
    return result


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
    selected_facts = facts.filter(owner__in=ids)
    occurrences = selected_facts.values_list("owner","occurrence_id").order_by(
        "owner","occurrence_id").distinct()[:MAX_OCCURRENCES + 1]
    occurrence_count = len(list(occurrences))
    citations = selected_facts.order_by("pk").values_list("pk",flat=True)[:MAX_CITATIONS + 1]
    citation_count = len(list(citations))
    budget = ReportBudget()
    limited = False
    try:
        budget.add_findings(len(chosen))
        budget.add_occurrences(occurrence_count)
        budget.add_citations(citation_count)
        budget.add_payload({"summary":draft.body["summary"],"gaps":draft.body["gaps"]})
    except ReportLimitError as error:
        problems.append(limit_issue(error))
        limited = True
    latest = ({str(r.finding_id):r for r in Enrichment.objects.filter(authority__engagement=case,
        finding_id__in=ids).select_related("revision").order_by("finding_id","-created_at","-pk").distinct("finding_id")}
        if not limited else {})
    groups = defaultdict(list)
    cited = set()
    if not limited:
        attempt_number = Attempt.objects.filter(
            pk=OuterRef("observation__reading__job__attempt_id")).values("number")[:1]
        facts_in_order = selected_facts.annotate(attempt_number=Subquery(attempt_number)).select_related(
            "observation__reading__job").order_by("batch_id","observation_id","field","pk")
        try:
            for fact in facts_in_order.iterator(chunk_size=QUERY_CHUNK_SIZE):
                evidence = source_view(fact)
                budget.add_payload(evidence)
                groups[str(fact.owner),fact.occurrence_id].append(evidence)
                cited.add(fact.observation.reading.receipt_id)
        except ReportLimitError as error:
            problems.append(limit_issue(error))
            limited = True
    items = []
    associations = approved(case) if not limited else {}
    positions = {key:index for index,key in enumerate(ids)}
    if not limited:
        try:
            for (owner, occurrence), evidence in sorted(
                    groups.items(),key=lambda pair:(positions[pair[0][0]],str(pair[0][1]))):
                if owner not in chosen:
                    continue
                row, link = chosen[owner], latest.get(owner)
                values = dict(finding_id=owner,version=row.version,verdict=row.verdict,severity=row.reported or "unknown",
                              priority=row.priority,criticality=row.importance,asset_id=row.asset_id,service_id=row.service_id)
                association = associations.get(occurrence)
                if association:
                    values.update(asset_id=association["asset_id"],service_id=association["service_id"],
                                  service_decision_id=association["decision_id"],
                                  inventory_observation=association["inventory_observation"])
                if link:
                    values.update(reference=link.revision.external_key,reference_version=link.revision.revision,
                                  revision_id=link.revision_id, enrichment_id=link.pk, rule=link.policy_release)
                item = dict(occurrence_id=occurrence, title=row.display_title or row.title,
                            values=values, evidence=evidence)
                budget.add_payload({"title":item["title"],"values":values})
                items.append(item)
        except ReportLimitError as error:
            problems.append(limit_issue(error))
            limited = True
    if limited:
        items = []
        cited = set()
    else:
        # All current Nmap inventory is included in capture_context. Bind its receipts
        # to the same frozen snapshot and verify them just like finding evidence.
        cited.update(current(AssetSource,case).filter(observation__reading__source="nmap",
            observation__kind="host", field="address").values_list(
                "observation__reading__receipt_id",flat=True).distinct())
        problems.extend(originals(case,cited))
    scope = case.scope_version
    receipts = Receipt.objects.filter(engagement=case,pk__in=cited).order_by("number","pk")
    grouped = grouped_endpoints(case, associations)
    assets = current(AssetSource,case).exclude(asset_id__in=grouped)
    try:
        receipt_rows = report_rows(receipts.values("id","number","original_name","sha256","size_bytes"),budget) if not limited else []
        tasks = report_rows(Task.objects.filter(engagement=case).order_by("number").values(
            "id","number","name","state","created_at"),budget) if not limited else []
        operations = report_rows(Operation.objects.filter(engagement=case).order_by("task_id","position").values(
            "id","task_id","position","source","state","reason","created_at"),budget) if not limited else []
        attempt_rows = report_rows(Attempt.objects.filter(engagement=case).order_by("operation_id","number").values(
            "id","operation_id","number","outcome","started_at","ended_at"),budget) if not limited else []
        report_context = capture_context(case,receipts,budget,grouped) if not limited else empty_context()
    except ReportLimitError as error:
        problems.append(limit_issue(error))
        limited = True
        items, receipt_rows, tasks, operations, attempt_rows = [], [], [], [], []
        report_context = empty_context()
    projection = dict(engagement=case.pk, version=case.version, dictionary=case.dictionary_version_id,
        scope=dict(id=scope.pk,limits=scope.limits["items"],exclusions=scope.exclusions["items"],authorization=scope.authorization_id),
        reviewer=reviewer.account.display_name if reviewer else "", reviewer_period=reviewer.pk if reviewer else None,
        reviewer_id=reviewer.account_id if reviewer else None, analyst=draft.editor_id, assignment=draft.body["period"],
        draft_version=draft.version, summary=draft.body["summary"], gaps=draft.body["gaps"],
        receipts=receipt_rows, tasks=tasks, operations=operations, attempts=attempt_rows,
        assets=assets.values("asset_id").distinct().count(),
        services=assets.exclude(service_id=None).values("service_id").distinct().count(),
        relations=active_relations(case).values("relation_id").distinct().count(),
        findings=len(chosen), occurrences=occurrence_count)
    projection['report_context'] = report_context
    if not limited:
        try:
            budget.add_payload({key:projection[key] for key in (
                "engagement","version","dictionary","scope","reviewer","reviewer_period","reviewer_id",
                "analyst","assignment","draft_version","assets","services","relations","findings","occurrences")})
        except ReportLimitError as error:
            problems.append(limit_issue(error))
            items = []
            limited = True
    if limited:
        projection.update(receipts=[],tasks=[],operations=[],attempts=[])
        projection["report_context"] = empty_context()
        items = []
    header_json, items_json = canonical(projection), canonical(items)
    if not limited:
        try:
            budget.add_snapshot_bytes(len(header_json.encode("utf-8")) + len(items_json.encode("utf-8")))
        except ReportLimitError as error:
            problems.append(limit_issue(error))
            projection.update(receipts=[],tasks=[],operations=[],attempts=[])
            projection["report_context"] = empty_context()
            header_json, items_json = canonical(projection), canonical([])
    return json.loads(header_json), json.loads(items_json), problems
