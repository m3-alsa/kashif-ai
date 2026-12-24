"""API02 J5. Filter the current citations before counting, paging or restoring a detail."""
from uuid import UUID

from django.db.models import F, OuterRef, Prefetch, Q, Subquery
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import Coalesce, Lower

from access.api.inputs import identifier
from access.mandates import found, visible
from access.services import Denied
from evidence.models import Reading, Receipt
from workflow.models import Attempt
from .models import FieldSource, Finding, Occurrence, AssetSource
from .rules import LEVELS

PAGES = {"findings", "occurrences"}
DETAILS = {"occurrences", "finding"}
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
    facts = citations(case)
    for param, key in LINKS.items():
        if param in params:
            facts = facts.filter(**{"observation__reading__"+key:uid(params[param])})
    if "batch_id" in params:
        facts = facts.filter(batch_id=uid(params["batch_id"]))
    if "asset_id" in params:
        aliases = AssetSource.objects.filter(engagement=case, asset_id=uid(params["asset_id"]))
        facts = facts.filter(observation_id__in=aliases.values("observation_id"))
    rows = Finding.objects.filter(client_id=case.client_id, archived_at=None,
                                  pk__in=facts.values("occurrence__finding_id"))
    # Use one current record for both source values. Metadata from a retired
    # interpretation or a later window must never fill missing fields here.
    records = facts.filter(field="matched-at", occurrence__finding_id=OuterRef("pk")).order_by(
        F("observation__observed_at").desc(nulls_last=True), "-created_at", "pk")
    rows = rows.alias(latest=Subquery(records.values("observation__normalized")[:1])).annotate(
        display_title=Coalesce(KeyTextTransform("info.name", "latest"), KeyTextTransform("template-id", "latest")),
        reported=Lower(KeyTextTransform("info.severity", "latest")))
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
    return dict(id=row.pk, title=row.display_title, severity=row.reported if row.reported in LEVELS else "unknown",
                verdict=row.verdict,
                asset_id=row.asset_id, service_id=row.service_id, version=row.version,
                priority=row.priority, priority_reason="No priority decision" if row.priority is None else "Assigned")


def source_view(source):
    reading = source.observation.reading
    return dict(field=source.field, observation_id=source.observation_id, reading_id=reading.pk,
                receipt_id=reading.receipt_id, input_id=reading.input_id, job_id=reading.job_id,
                attempt_id=reading.job.attempt_id, attempt_number=source.attempt_number,
                locator=source.locator["path"], batch_id=source.batch_id)


def occurrence_view(row):
    return dict(id=row.pk, batch_id=row.batch_id, observed_at=row.observed_at,
                sources=[source_view(s) for s in row.current_sources])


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
        if not readings:
            return dict(rows=None, unique_findings=None, confirmed=None, partial=True)
        records = facts.filter(occurrence__finding__in=rows).values("observation_id").distinct()
        return dict(rows=records.count(), unique_findings=rows.count(),
                    confirmed=rows.filter(verdict="confirmed").count(), partial=not complete)
    if action == "findings":
        return rows, finding_view, scope
    request.target = found(rows, pk=pk)
    if action == "finding":
        return finding_view(request.target)
    attempts = Attempt.objects.filter(engagement=case, pk=OuterRef("observation__reading__job__attempt_id"))
    sources = facts.select_related("observation__reading__job").annotate(
        attempt_number=Subquery(attempts.values("number")[:1])).order_by("observation_id", "field")
    occurrences = Occurrence.objects.filter(engagement=case, finding_id=pk,
        pk__in=facts.values("occurrence_id")).prefetch_related(
            Prefetch("fieldsource_set", queryset=sources, to_attr="current_sources"))
    return occurrences, occurrence_view, scope
