"""Read-only, engagement-scoped projections for API02 J4."""
from collections import defaultdict
from uuid import UUID

from django.db.models import F, Prefetch, Q, Subquery, OuterRef

from access.api.inputs import identifier
from access.mandates import found, visible
from access.services import Denied
from .models import Asset, AssetRelation, AssetSource, RelationSource, Service

PAGES = {"assets", "services", "assetSources", "serviceLinks", "relations"}
DETAILS = {"services", "assetSources", "serviceLinks"}


def current(model, case):
    """Only the applied interpretation is current, even when an earlier one still exists."""
    return model.objects.filter(
        engagement=case, client_id=case.client_id,
        observation__reading__context__current_reading_id=F("observation__reading_id"),
    )


def active_relations(case):
    """Rejected evidence remains in history, never in a live or frozen relationship count."""
    return current(RelationSource,case).exclude(relation__state="rejected")


def asset_view(row, endpoints):
    aliases = sorted({r.value for r in row.aliases if r.value!=row.display_name})
    return dict(id=row.pk, aliases=aliases, endpoint_ids=endpoints.get(row.pk,[]), kind=row.kind, version=row.version, display_name=row.display_name,
                criticality=row.criticality, criticality_basis=row.criticality_basis, last_seen=row.last_seen)


def service_view(row):
    return dict(id=row.pk, asset_id=row.asset_id, endpoint=row.endpoint, transport=row.transport,
                port=row.port, name=row.reported_name, product=row.reported_product,
                release=row.reported_release, version=row.version)


def fact_view(row):
    return dict(asset_id=row.asset_id, service_id=row.service_id, observation_id=row.observation_id,
                field=row.field, value=row.value, locator=row.locator["path"])


def relation_view(row):
    return dict(id=row.pk, from_asset_id=row.from_asset_id, to_asset_id=row.to_asset_id,
                kind=row.kind, state=row.state, sources=[s.observation_id for s in row.citations],
                version=row.version)


def listing(request, live, action, pk, search):
    """Reauthorize the parent and both ends of an edge before applying pagination."""
    detail = action in DETAILS
    try:
        case_id = UUID(request.GET.get("engagement_id", "")) if detail else pk
    except ValueError:
        raise Denied("invalid", 400) from None
    case = found(visible(request.actor), pk=case_id)
    period = getattr(case, "period", live.pk)
    if detail or "X-Period-ID" in request.headers:
        if identifier(request, "X-Period-ID") != period:
            raise Denied("forbidden")
    request.target = case
    scope = (str(case.pk), str(period), search)
    facts = current(AssetSource, case)
    # Collapse field citations before joining assets, even before PostgreSQL has
    # collected statistics on a freshly approved batch.
    active_ids = facts.order_by().values("asset_id").distinct()
    assets = Asset.objects.filter(client_id=case.client_id, pk__in=active_ids)
    if action == "assets":
        from .service_links import approved, grouped_endpoints
        grouped = grouped_endpoints(case, approved(case))
        endpoints = defaultdict(list)
        for endpoint, target in sorted(grouped.items()):
            endpoints[target].append(endpoint)
        aliases = facts.filter(Q(field__in=("address","hostname","matched-at")) |
            Q(field__startswith="hostname.") | Q(field__startswith="address."))
        assets = assets.exclude(pk__in=grouped).prefetch_related(
            Prefetch("assetsource_set",queryset=aliases,to_attr="aliases"))
        if search:
            aliases = aliases.filter(value__icontains=search)
            assets = assets.filter(Q(display_name__icontains=search) | Q(pk__in=aliases.order_by().values("asset_id").distinct()))
        return assets, lambda row:asset_view(row,endpoints), scope
    if action == "relations":
        sources = current(RelationSource, case).order_by("observation_id")
        edges = AssetRelation.objects.filter(
            client_id=case.client_id, from_asset__in=assets, to_asset__in=assets,
            pk__in=sources.values("relation_id"),
        ).prefetch_related(Prefetch("relationsource_set", queryset=sources, to_attr="citations"))
        return edges, relation_view, scope

    request.target = found(assets, pk=pk)
    facts = facts.filter(asset_id=pk)
    if action == "serviceLinks":
        from .service_links import proposals, result_facts
        choices = dict(proposals(case, asset=pk))
        return result_facts(case).filter(pk__in=choices), lambda fact:choices[fact.pk], scope
    if action == "assetSources":
        return facts, fact_view, scope

    return reported_services(facts).filter(asset_id=pk), service_view, scope


def reported_services(facts):
    """Use the same applied observations for both the inventory and report snapshot."""
    # A later interpretation may omit optional fields. Never fill them from a retired reading.
    def reported(field):
        candidates = facts.filter(service_id=OuterRef("pk"), field=field).order_by(
            F("observation__observed_at").desc(nulls_last=True), "-created_at", "-observation__ordinal", "pk")
        return Subquery(candidates.values("value")[:1])

    return Service.objects.filter(pk__in=facts.values("service_id")).annotate(
        reported_name=reported("service"), reported_product=reported("product"),
        reported_release=reported("release"))
