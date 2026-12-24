"""Persist a versioned comparison without mutating either finding or its verdict."""
from rest_framework import serializers

from access.api.inputs import identifier, number, payload
from access.mandates import found, require, visible
from access.models import Assignment, DecisionContext
from access.services import Denied, recorded_write, require_version
from evidence.models import Batch
from workflow.jobs import now
from .models import BatchComparison
from .queries import candidates, profile
from .rules import compare


class Baseline(serializers.Serializer):
    baseline_id = serializers.UUIDField()
    baseline_version = serializers.IntegerField(min_value=1, max_value=9007199254740991)


def save(request, pk):
    case = found(visible(request.actor), batch__pk=pk)
    if identifier(request, "X-Period-ID") != case.period:
        raise Denied("forbidden")
    assignment = Assignment.objects.get(pk=case.period)
    key = identifier(request, "Idempotency-Key")
    version = number(request.headers.get("X-Expected-Version", ""), 9007199254740991)
    body = payload(request, "compareBatch", Baseline)
    require(body["baseline_id"] != pk, "baseline_id")
    batches = Batch.objects.filter(engagement=case, client_id=case.client_id)
    left = found(batches, pk=body["baseline_id"])
    right = found(batches, pk=pk)

    def snapshot(batch):
        complete, versions, ids = profile(case, batch)
        require(ids)
        rows, _ = candidates(case, {"batch_id":str(batch.pk)})
        return complete, versions, ids, {str(item) for item in rows.values_list("pk", flat=True)}

    def decide():
        # Directory lock serializes file admission, reading selection and this snapshot.
        require_version(left, body["baseline_version"])
        require_version(right, version)
        a, va, ids_a, before = snapshot(left)
        b, vb, ids_b, after = snapshot(right)
        diff = compare(left, right, before, after, a and b and va == vb)
        authority = DecisionContext.objects.create(client_id=case.client_id, engagement=case,
            assignment=assignment, scope_version_id=case.scope_version_id, actor=request.actor,
            actor_role=request.actor.role, authorization_id=case.scope_version.authorization_id,
            action="compareBatch", decided_at=now())
        request.decision_context_id = authority.pk
        return BatchComparison.objects.create(client_id=case.client_id, baseline=left, candidate=right,
            authority=authority, coverage=diff["scope"], rationale=diff["rationale"],
            scope=dict(diff=diff, baseline_version=left.version, candidate_version=right.version,
                       before=sorted(before), after=sorted(after), baseline_readings=ids_a, candidate_readings=ids_b))

    result = recorded_write(request, assignment, "compareBatch", key, version, body, BatchComparison, decide)
    if isinstance(result, Denied):
        return result
    request.target = result
    return dict(id=result.pk, **result.scope["diff"])
