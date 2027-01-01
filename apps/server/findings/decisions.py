"""D08.1 writes are serialized with reading selection and assignment changes."""
from rest_framework import serializers

from access.api.inputs import identifier, number, payload
from access.mandates import bump, found, require, visible
from access.models import Assignment, DecisionContext
from access.services import Denied, recorded_write, require_version
from workflow.jobs import now
from knowledge import priority
from . import service_links
from .match_rules import transition
from .models import Finding, FindingDecision, MatchDecision, Occurrence
from .queries import VERDICTS, candidates, citations, finding_view, links, match_log

WRITES = {"reviewService", "decideFinding", "match", "enrich"}


class Verdict(serializers.Serializer):
    occurrence_id = serializers.UUIDField()
    verdict = serializers.ChoiceField(choices=sorted(VERDICTS-{"pending"}))
    reason = serializers.CharField(max_length=4000)


class Match(serializers.Serializer):
    right_id = serializers.UUIDField()
    right_version = serializers.IntegerField(min_value=1, max_value=9007199254740991)
    action = serializers.ChoiceField(choices=("merge","reject","separate","undo"))
    previous_id = serializers.UUIDField(required=False)
    reason = serializers.CharField(max_length=4000)


def proof(facts):
    """Capture the exact observations, independent of future reading replacements."""
    return sorted(str(pk) for pk in facts.values_list("observation_id", flat=True).distinct())


def record_verdict(case, left, body, authority):
    current, facts = candidates(case, {})
    row = found(current, pk=left.pk)
    occurrence = Occurrence.objects.filter(engagement=case, finding=left, pk=body["occurrence_id"]).first()
    require(occurrence and facts.filter(occurrence=occurrence).exists(), "occurrence_id")
    sources = proof(facts.filter(owner=left.pk, batch_id=occurrence.batch_id))
    before = finding_view(row)
    require(left.verdict != body["verdict"], "verdict")
    # A change of technical judgement invalidates any previous priority.
    bump(left, verdict=body["verdict"], priority=None)
    after = dict(before, verdict=left.verdict, version=left.version, priority=None,
                 priority_reason="No priority decision")

    def snapshot(view):
        return {key:str(value) if value is not None and key.endswith("id") else value
                for key,value in view.items()}

    return FindingDecision.objects.create(finding=left, client_id=case.client_id,
        occurrence=occurrence, authority=authority, revision=left.version, reason=body["reason"],
        before_values=snapshot(before), after_values=dict(snapshot(after), sources=sources))


def record_link(case, left, right, body, authority):
    require_version(right, body["right_version"])
    require(left.asset_id == right.asset_id and left.service_id == right.service_id, "right_id")
    previous = None
    if "previous_id" in body:
        previous = found(match_log(case), pk=body["previous_id"])
    active = links(case)
    try:
        linked = transition(body["action"], left.pk, right.pk, active, previous)
    except ValueError:
        raise Denied("invalid_transition",409) from None
    facts = citations(case)

    def state(joined):
        return dict(linked=joined, left_version=left.version, right_version=right.version,
                    left_verdict=left.verdict, right_verdict=right.verdict,
                    left_sources=proof(facts.filter(occurrence__finding=left)),
                    right_sources=proof(facts.filter(occurrence__finding=right)))

    before = state(active.get(right.pk)==left.pk)
    if previous:
        # Reject stale reversals, including a changed reading with unchanged verdict.
        require(previous.after_values == before)
    bump(left, verdict=left.verdict)
    bump(right, verdict=right.verdict)
    return MatchDecision.objects.create(client_id=case.client_id, actor_context=authority,
        left_finding=left, right_finding=right, action=body["action"], previous=previous,
        reason=body["reason"], rule_release="same-asset-v1", before_values=before,
        after_values={**before,"linked":linked,"left_version":left.version,"right_version":right.version})


def write(request, action, pk):
    """Reauthorize both sides before replay. Lock in UUID order to avoid inversion."""
    period = identifier(request, "X-Period-ID")
    case = visible(request.actor).filter(period=period).first()
    if not case:
        raise Denied("forbidden")
    assignment = Assignment.objects.get(pk=period, account=request.actor)
    key = identifier(request, "Idempotency-Key")
    version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    matching = action == "match"
    body = payload(request, action, {"reviewService":service_links.ServiceReview, "match":Match, "decideFinding":Verdict, "enrich":priority.Enrich}[action])
    targets = {pk}
    if matching:
        require(body["right_id"] != pk, "right_id")
        targets.add(body["right_id"])
    current = citations(case).values("occurrence__finding_id")
    rows = Finding.objects.select_for_update().filter(client_id=case.client_id, archived_at=None,
        pk__in=current).filter(pk__in=targets).order_by("pk")
    locked = {item.pk:item for item in rows}
    if set(locked) != targets:
        raise Denied("not_found",404)
    left = locked[pk]

    def decide():
        require_version(left, version)
        authority = DecisionContext.objects.create(client_id=case.client_id, engagement=case,
            assignment=assignment, scope_version_id=case.scope_version_id, actor=request.actor,
            actor_role=request.actor.role, authorization_id=case.scope_version.authorization_id,
            action=action, decided_at=now())
        request.decision_context_id = authority.pk
        if action == "reviewService":
            return service_links.record(case,left,body,authority)
        if action == "enrich":
            return priority.attach(case, left, body, authority)
        if matching:
            return record_link(case, left, locked[body["right_id"]], body, authority)
        return record_verdict(case, left, body, authority)

    model = {"reviewService":FindingDecision, "match":MatchDecision,"decideFinding":FindingDecision,"enrich":priority.Enrichment}[action]
    result = recorded_write(request, assignment, action, key, version, body, model, decide)
    if isinstance(result, Denied):
        return result
    request.target = result
    if action == "reviewService":
        return dict(id=result.pk,version=result.revision)
    if action == "enrich":
        return dict(id=result.pk,version=result.prior_version+1)
    if matching:
        return dict(id=result.pk,version=result.after_values["left_version"])
    return {name:value for name,value in result.after_values.items() if name!="sources"}
