"""Build the report solely from the accepted copy and the current editorial revision."""
from .freeze import digest, issue, originals
from .models import Recommendation, SnapshotItem
from .inventory_labels import asset_names
from .word import AR_RELEASE, RELEASE, SECTIONS


def frozen_inventory(rows):
    names = asset_names(rows)
    return [dict(id=r["id"],name=names[r["id"]],services=r["services"]) for r in rows]


def frozen_context(snapshot):
    context = snapshot.frozen.get("report_context",{})
    return dict(client=context.get("client","Client not recorded"),case=context.get("case","Assessment"),
                period=context.get("period","Period not recorded"),inventory=frozen_inventory(context.get("inventory",[])))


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


def content(row, release=RELEASE):
    # Keep the English snapshot byte-compatible with already queued publications.
    if release not in (RELEASE, AR_RELEASE):
        raise ValueError("Unknown report template")
    snapshot = row.decision.snapshot
    header = snapshot.frozen
    context = header.get("report_context",{})
    observed = context.get("observed",{})
    files = [dict(r,observed=observed.get(r["id"])) for r in header["receipts"]]
    items = [dict(id=str(r.pk),**r.values_copy,evidence=r.sources["evidence"])
             for r in SnapshotItem.objects.filter(snapshot=snapshot).order_by("ordinal")]
    work = editor(row)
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
    issues = originals(row.engagement,{r["id"] for r in body["overview"]["receipts"]})
    if not body["text"].strip():
        issues.append(issue("missing_text","/working_text","Write and save the executive summary."))
    release = body.get("template_release", RELEASE)
    return dict(preview_digest=digest([release,row.decision.snapshot.sha256,row.version,body]),
                **({"document":body["document"]} if "document" in body else {}),
                template_release=release,version=row.version,sections=list(SECTIONS),issues=issues,
                inventory=frozen_inventory(body["overview"]["inventory"]),
                links=[dict(source=a,kind=k,target=b) for a,k,b in body["overview"]["links"]],
                partial=body["overview"]["partial"])
