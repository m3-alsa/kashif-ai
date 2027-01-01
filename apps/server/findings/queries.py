"""API02 J5. Filter the current citations before counting, paging or restoring a detail."""
from uuid import UUID

from django.db.models import Case, F, OuterRef, Prefetch, Q, Subquery, TextField, UUIDField, Value, When
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import Coalesce, Lower

from access.api.inputs import identifier
from access.mandates import found, visible
from access.models import Account
from access.services import Denied
from evidence.models import Reading, Receipt
from evidence.mapped import MEDIA
from workflow.models import Attempt
from knowledge import priority
from .models import FieldSource, Finding, Occurrence, AssetSource, FindingDecision, MatchDecision
from .rules import LEVELS

PAGES = {"findings", "occurrences", "matches", "decisions", "enrichmentHistory"}
DETAILS = {"occurrences", "finding", "matches", "decisions", "enrichmentHistory"}
LINKS = {"operation_id": "operation_id", "attempt_id": "job__attempt_id", "reading_id": "pk"}
FILTERS = set(LINKS) | {"severity", "verdict", "q", "asset_id", "batch_id"}
VERDICTS = {"pending", "potential", "confirmed", "false_positive", "inconclusive"}


def uid(value):
    try:
        return UUID(value)
    except ValueError:
        raise Denied("invalid", 400) from None


def current(case):
    return Reading.objects.filter(engagement=case, context__current_reading_id=F("pk"))


def citations(case):
    return FieldSource.objects.filter(engagement=case, observation__reading__in=current(case))


def match_log(case):
    """Require visible citations for both ends. Never expose a hidden counterpart."""
    visible_ids = citations(case).filter(occurrence__finding__archived_at=None).values("occurrence__finding_id")
    return MatchDecision.objects.filter(client_id=case.client_id, actor_context__engagement=case,
        left_finding_id__in=visible_ids, right_finding_id__in=visible_ids)


def links(case):
    """Fold the latest immutable event per secondary into a one-level projection."""
    events = match_log(case).order_by("right_finding_id", "-created_at", "-pk").distinct("right_finding_id")
    return {right:left for right,left,joined in events.values_list(
        "right_finding_id","left_finding_id","after_values__linked") if joined}


def match_view(row):
    return dict(id=row.pk, left_finding_id=row.left_finding_id, right_finding_id=row.right_finding_id,
        action=row.action, previous_id=row.previous_id, rule_release=row.rule_release, reason=row.reason,
        before=row.before_values, after=row.after_values, decided_at=row.created_at)


def decision_view(row):
    return dict(id=row.pk, revision=row.revision, verdict=row.after_values["verdict"],
        previous=row.before_values["verdict"], occurrence_id=row.occurrence_id, reason=row.reason,
        sources=row.after_values["sources"], decided_at=row.created_at, actor_id=row.authority.actor_id)


def profile(case, batch=None):
    """All receipts must have a complete interpretation to claim equal coverage."""
    readings = current(case)
    receipts = Receipt.objects.filter(engagement=case)
    if batch:
        receipts = receipts.filter(batch=batch)
        readings = readings.filter(batch=batch)
    rows = list(readings.values_list("pk", "receipt_id", "state", "profile_version_id"))
    complete = bool(rows) and all(state == "complete" for _, _, state, _ in rows)
    complete = complete and receipts.count() == len({row[1] for row in rows})
    return complete, {row[3] for row in rows}, sorted(str(row[0]) for row in rows)


def candidates(case, params):
    """Keep all source filters on one observation, including the selected asset alias."""
    mapping = links(case)
    owner = Case(*(When(occurrence__finding_id=k, then=Value(v)) for k,v in mapping.items()),
                 default=F("occurrence__finding_id"), output_field=UUIDField())
    facts = citations(case).annotate(owner=owner)
    for param, key in LINKS.items():
        if param in params:
            facts = facts.filter(**{"observation__reading__"+key:uid(params[param])})
    if "batch_id" in params:
        facts = facts.filter(batch_id=uid(params["batch_id"]))
    if "asset_id" in params:
        from .service_links import approved
        selected_asset = uid(params["asset_id"])
        aliases = AssetSource.objects.filter(engagement=case, asset_id=selected_asset)
        pinned = [pk for pk, row in approved(case).items() if row["asset_id"]==selected_asset]
        facts = facts.filter(Q(observation_id__in=aliases.values("observation_id")) | Q(occurrence_id__in=pinned))
    rows = Finding.objects.filter(client_id=case.client_id, archived_at=None,
                                  pk__in=facts.values("owner"))
    # Use one current record for both source values. Metadata from a retired
    # interpretation or a later window must never fill missing fields here.
    records = facts.filter(field__in=("matched-at","address"), owner=OuterRef("pk")).order_by(
        # Prefer the primary label when both records survive the requested filters.
        Case(When(occurrence__finding_id=F("owner"), then=Value(0)), default=Value(1)),
        F("observation__observed_at").desc(nulls_last=True), "-created_at", "pk")
    rows = rows.alias(latest=Subquery(records.values("observation__normalized")[:1])).annotate(
        importance=F("asset__criticality"),
        asset_label=F("asset__display_name"),
        reader_source=Coalesce(KeyTextTransform("tool","latest"),
            Subquery(records.values("observation__reading__profile_version__profile__source")[:1]),output_field=TextField()),
        last_observed=Subquery(records.order_by(F("observation__observed_at").desc(nulls_last=True))
                               .values("observation__observed_at")[:1]),
        display_title=Coalesce(KeyTextTransform("name","latest"),KeyTextTransform("info.name", "latest"),
                               KeyTextTransform("template-id", "latest")),
        reported=Lower(Coalesce(KeyTextTransform("severity","latest"),KeyTextTransform("info.severity", "latest"))))
    for field, choices in (("severity", LEVELS), ("verdict", VERDICTS)):
        if field in params:
            if params[field] not in choices:
                raise Denied("invalid", 400)
            if field == "verdict":
                rows = rows.filter(verdict=params[field])
            elif params[field] == "unknown":
                rows = rows.filter(Q(reported__isnull=True) | ~Q(reported__in=LEVELS[:-1]))
            else:
                rows = rows.filter(reported=params[field])
    if "q" in params:
        term = params["q"].strip()
        if not term or len(term) > 120 or "\x00" in term:
            raise Denied("invalid", 400)
        rows = rows.filter(Q(display_title__icontains=term) | Q(definition_key__icontains=term)
                           | Q(asset__display_name__icontains=term))
    return rows, facts


def finding_view(row):
    return dict(id=row.pk, asset_name=row.asset_label, source=row.reader_source,
                last_seen=row.last_observed.isoformat().replace("+00:00","Z") if row.last_observed else None,
                title=row.display_title, severity=row.reported if row.reported in LEVELS else "unknown",
                verdict=row.verdict, asset_importance=row.importance, created_at=row.created_at.isoformat().replace("+00:00","Z"),
                asset_id=row.asset_id, service_id=row.service_id, version=row.version,
                priority=row.priority, priority_reason=priority.explain(row))


def source_view(source):
    reading = source.observation.reading
    return dict(field=source.field, observation_id=source.observation_id, reading_id=reading.pk,
                receipt_id=reading.receipt_id, input_id=reading.input_id, job_id=reading.job_id,
                attempt_id=reading.job.attempt_id, attempt_number=source.attempt_number,
                locator=source.locator["path"], batch_id=source.batch_id)


def occurrence_view(row):
    return dict(id=row.pk, batch_id=row.batch_id, observed_at=row.observed_at,
                sources=[source_view(s) for s in row.batch.current_sources])


def first_review_options(case):
    """Newest usable results reading per unapproved context, never a replacement.

    Scope before ranking. Keep the response bounded and omit file names, issues
    and raw observations. The evidence view rechecks access before comparison.
    """
    candidates = Reading.objects.filter(
        engagement=case, context__engagement=case, receipt__engagement=case,
        context__current_reading_id__isnull=True, source__in=("nuclei",*MEDIA),
        state__in=("complete", "partial"), counts__observations__gt=0,
    )
    latest = candidates.order_by("context_id", "-started_at", "-pk").distinct("context_id")
    rows = candidates.filter(pk__in=Subquery(latest.values("pk"))).order_by("-started_at", "-pk")
    return [
        dict(id=row.pk, batch_id=row.batch_id, receipt_id=row.receipt_id,
             number=row.receipt.number, state=row.state, count=row.counts["observations"])
        for row in rows.select_related("receipt").only(
            "batch_id", "receipt_id", "receipt__number", "state", "counts"
        )[:3]
    ]


def read(request, live, action, pk):
    query = request.GET
    detail = action in DETAILS
    case = found(visible(request.actor), pk=uid(query.get("engagement_id", "")) if detail else pk)
    period = getattr(case, "period", live.pk)
    if detail or "X-Period-ID" in request.headers:
        if identifier(request, "X-Period-ID") != period:
            raise Denied("forbidden")
    request.target = case
    filters = {name:query[name] for name in FILTERS if name in query}
    scope = (str(case.pk), str(period), sorted(filters.items()))
    rows, facts = candidates(case, filters)
    if action == "summary":
        complete, _, readings = profile(case)
        scoped = current(case)
        for param, key in LINKS.items():
            if param in filters:
                scoped = scoped.filter(**{key:uid(filters[param])})
        if "batch_id" in filters:
            scoped = scoped.filter(batch_id=uid(filters["batch_id"]))
        if not readings or not scoped.exists():
            result = dict(rows=None, unique_findings=None, confirmed=None, partial=True)
        else:
            records = facts.filter(owner__in=rows.values("pk")).values("observation_id").distinct()
            result = dict(rows=records.count(), unique_findings=rows.count(),
                          confirmed=rows.filter(verdict="confirmed").count(), partial=not complete)
        if (request.actor.role == Account.Role.ANALYST and not filters
                and not result["unique_findings"] and "X-Period-ID" in request.headers):
            result["review_readings"] = first_review_options(case)
        return result
    if action == "findings":
        return rows, finding_view, scope
    if action in ("matches","decisions"):
        originals = citations(case).values("occurrence__finding_id")
        request.target = found(Finding.objects.filter(pk__in=originals,client_id=case.client_id),pk=pk)
        if action == "matches":
            history = match_log(case).filter(Q(left_finding_id=pk)|Q(right_finding_id=pk))
            return history, match_view, scope
        verdicts = FindingDecision.objects.filter(authority__engagement=case, after_values__has_key="verdict",
            finding_id=pk, client_id=case.client_id).select_related("authority")
        return verdicts, decision_view, scope
    request.target = found(rows, pk=pk)
    if action == "enrichmentHistory":
        items = priority.Enrichment.objects.filter(finding_id=pk, client=case.client_id,
            authority__engagement=case).select_related("revision")
        return items, priority.view, scope
    if action == "finding":
        return finding_view(request.target)
    attempts = Attempt.objects.filter(engagement=case, pk=OuterRef("observation__reading__job__attempt_id"))
    facts = facts.filter(owner=pk)
    sources = facts.select_related("observation__reading__job").annotate(
        attempt_number=Subquery(attempts.values("number")[:1])).order_by("observation_id", "field")
    # Keep the primary appearance for each batch, even when it has multiple sources.
    members = Occurrence.objects.filter(engagement=case, pk__in=facts.values("occurrence_id"))
    # Pick the primary once per batch. A correlated LIMIT here repeatedly evaluates
    # the entire current-source membership query for every candidate occurrence.
    # Keep ordering inside the subquery so the outer cursor can order by its own key.
    preferred = members.order_by(
        "batch_id", Case(When(finding_id=pk, then=Value(0)), default=Value(1)), "pk"
    ).distinct("batch_id").values("pk")
    occurrences = Occurrence.objects.filter(engagement=case, pk__in=preferred).select_related(
        "batch"
    ).prefetch_related(Prefetch("batch__fieldsource_set", queryset=sources, to_attr="current_sources"))
    return occurrences, occurrence_view, scope
