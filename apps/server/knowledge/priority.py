"""Manual links cite an immutable local revision. They cannot change a technical verdict."""
from django.db import connection
from django.utils.timezone import now
from rest_framework import serializers

from access.mandates import bump, found, require
from .imports import heads
from .models import Enrichment, ReferenceRevision

RANK = {"critical":1, "high":2, "medium":3, "low":4, "info":5}


class Enrich(serializers.Serializer):
    revision_id = serializers.UUIDField()
    explanation = serializers.CharField(max_length=4000)


def explain(row):
    if row.verdict != "confirmed":
        return "Priority requires a confirmed verdict."
    if row.reported not in RANK:
        return "Source severity is unknown."
    if row.priority is None:
        return "No reference assessment recorded."
    return f"P{row.priority} from confirmed source severity. Asset importance breaks ties only."


def attach(case, finding, body, authority):
    from findings.queries import candidates

    rows, facts = candidates(case,{})
    row = found(rows.select_related("asset"), pk=finding.pk)
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(82001)")
    ref = found(ReferenceRevision.objects.all(), pk=body["revision_id"])
    require(ref.action!="withdraw" and heads(ref.source,[ref.external_key])[ref.external_key].pk==ref.pk)
    priority = RANK.get(row.reported) if row.verdict=="confirmed" else None
    sources = facts.filter(owner=finding.pk).values_list("observation_id",flat=True).distinct()
    link = Enrichment.objects.create(finding=finding, revision=ref, authority=authority,
        client_id=case.client_id, prior_version=finding.version, policy_release="source-severity-v1",
        explanation=body["explanation"], inputs=dict(priority=priority, severity=row.reported or "unknown",
            criticality=row.asset.criticality, verdict=row.verdict, sources=sorted(str(v) for v in sources)))
    bump(finding, priority=priority)
    return link


def view(link):
    ref = link.revision
    return dict(id=link.pk, revision_id=link.revision_id, policy_release=link.policy_release,
                explanation=link.explanation, prior_version=link.prior_version, external_key=ref.external_key,
                revision=ref.revision, priority=link.inputs["priority"], severity=link.inputs["severity"],
                criticality=link.inputs["criticality"], verdict=link.inputs["verdict"],
                reference_severity=ref.data.get("severity") or None, created_at=link.created_at)
