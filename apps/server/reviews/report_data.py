"""Build the report solely from the accepted copy and the current editorial revision."""
from django.db.models import Func, IntegerField, TextField
from django.db.models.fields.json import KeyTransform
from django.db.models.functions import Cast

from .freeze import digest, issue, originals
from .models import Recommendation, Snapshot, SnapshotItem
from .inventory_labels import asset_names
from .report_limits import (MAX_OCCURRENCES, MAX_SNAPSHOT_BYTES, QUERY_CHUNK_SIZE,
                            ReportBudget, ReportLimitError, limit_issue)
from .word import AR_RELEASE, RELEASE, SECTIONS


def frozen_inventory(rows):
    names = asset_names(rows)
    return [dict(id=r["id"],name=names[r["id"]],services=r["services"]) for r in rows]


def frozen_context(snapshot):
    context = snapshot.frozen.get("report_context",{})
    return dict(client=context.get("client","Client not recorded"),case=context.get("case","Assessment"),
                period=context.get("period","Period not recorded"),inventory=frozen_inventory(context.get("inventory",[])))


class JsonArrayLength(Func):
    function = "jsonb_array_length"
    output_field = IntegerField()


class OctetLength(Func):
    function = "octet_length"
    output_field = IntegerField()


def editor(row):
    working = row.working_text or {}
    ids = working.get("recommendations",[])
    actions = Recommendation.objects.filter(decision_id=row.decision_id,pk__in=ids).in_bulk()
    by_key = {str(key):action for key,action in actions.items()}
    return dict(version=row.version,working_text=working.get("text"),correction_id=None,
        recommendations=[dict(item_id=str(by_key[key].item_id),body=by_key[key].body,
                              provenance=by_key[key].provenance,
                              **({"suggestion_item_id":working["sources"][key]}
                                 if key in working.get("sources",{}) else {})) for key in ids])


def blocked_content(row, release, error, snapshot_sha256):
    return dict(**({"template_release": release} if release != RELEASE else {}),
        reference=row.reference,client="",case="",period="",text="",
        overview=dict(receipts=[],inventory=[],links=[],partial=[]),items=[],recommendations=[],
        _report_limit=dict(metric=error.metric,limit=error.limit),
        _snapshot_sha256=snapshot_sha256)


def snapshot_items(snapshot, header, work, frozen_bytes):
    """Reject oversized persisted snapshots before caching or hydrating every row."""
    budget = ReportBudget()
    budget.add_snapshot_bytes(frozen_bytes)
    budget.add_payload(header)
    budget.add_payload(work)
    rows = SnapshotItem.objects.filter(snapshot=snapshot).order_by("ordinal")
    occurrence_ids = rows.values_list("pk",flat=True)[:MAX_OCCURRENCES + 1]
    budget.add_occurrences(len(list(occurrence_ids)))
    sizes = rows.annotate(
        citation_count=JsonArrayLength(KeyTransform("evidence","sources")),
        value_bytes=OctetLength(Cast("values_copy",TextField())),
        source_bytes=OctetLength(Cast("sources",TextField())),
    ).values_list("citation_count","value_bytes","source_bytes").iterator(
        chunk_size=QUERY_CHUNK_SIZE)
    for citations,value_bytes,source_bytes in sizes:
        budget.add_citations(citations)
        budget.add_snapshot_bytes(value_bytes + source_bytes)
    items = []
    values = rows.values("pk","values_copy","sources").iterator(chunk_size=QUERY_CHUNK_SIZE)
    for row in values:
        evidence = row["sources"]["evidence"]
        item = dict(id=str(row["pk"]),**row["values_copy"],evidence=evidence)
        budget.add_finding(item["values"]["finding_id"])
        budget.add_payload(item)
        items.append(item)
    return items,budget


def content(row, release=RELEASE):
    # Keep the English snapshot byte-compatible with already queued publications.
    if release not in (RELEASE, AR_RELEASE):
        raise ValueError("Unknown report template")
    snapshot_id = row.decision.snapshot_id
    snapshot_sha256, frozen_bytes = Snapshot.objects.annotate(
        frozen_bytes=OctetLength(Cast("frozen",TextField()))
    ).values_list("sha256","frozen_bytes").get(pk=snapshot_id)
    if frozen_bytes > MAX_SNAPSHOT_BYTES:
        return blocked_content(row,release,ReportLimitError("snapshot bytes"),snapshot_sha256)
    snapshot = row.decision.snapshot
    header = snapshot.frozen
    try:
        work = editor(row)
        items, budget = snapshot_items(snapshot,header,work,frozen_bytes)
        context = header.get("report_context",{})
        budget.add_payload({"reference":row.reference,"client":context.get("client","Client not recorded"),
                            "case":context.get("case","Assessment"),"period":context.get("period","Period not recorded")})
    except ReportLimitError as error:
        return blocked_content(row,release,error,snapshot_sha256)
    observed = context.get("observed",{})
    files = [dict(r,observed=observed.get(r["id"])) for r in header["receipts"]]
    document = (row.working_text or {}).get("document")
    overview = {**header, "receipts":files, "inventory":context.get("inventory",[]),
                "links":context.get("links",[]), "partial":context.get("partial",[]),
                "service_names":context.get("service_names",{})}
    return dict(**({"template_release": release} if release != RELEASE else {}),
        **({"document":document} if document else {}),
        reference=row.reference,client=context.get("client","Client not recorded"),
        case=context.get("case","Assessment"),period=context.get("period","Period not recorded"),
        text=work["working_text"] or "",overview=overview,
        items=items,recommendations=work["recommendations"])


def preview(row, body):
    """Bind approval to this template, immutable snapshot and exact working revision."""
    blocked = body.get("_report_limit")
    issues = ([limit_issue(ReportLimitError(blocked["metric"],blocked["limit"]))] if blocked else
              originals(row.engagement,{r["id"] for r in body["overview"]["receipts"]}))
    if not blocked and not body["text"].strip():
        issues.append(issue("missing_text","/working_text","Write and save the executive summary."))
    release = body.get("template_release", RELEASE)
    snapshot_sha256 = body.get("_snapshot_sha256") or row.decision.snapshot.sha256
    return dict(preview_digest=digest([release,snapshot_sha256,row.version,body]),
                **({"document":body["document"]} if "document" in body else {}),
                template_release=release,version=row.version,sections=list(SECTIONS),issues=issues,
                inventory=frozen_inventory(body["overview"]["inventory"]),
                links=[dict(source=a,kind=k,target=b) for a,k,b in body["overview"]["links"]],
                partial=body["overview"]["partial"])
