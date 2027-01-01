"""Review an association between saved observations, never mutate their identities."""
from collections import defaultdict
from hashlib import sha256
import json

from rest_framework import serializers

from access.mandates import bump
from access.services import Denied
from .inventory import active_relations, current
from .match_rules import service_basis
from .models import AssetSource, FindingDecision
from .queries import citations


class ServiceReview(serializers.Serializer):
    token = serializers.RegexField(r"^[0-9a-f]{64}$")
    action = serializers.ChoiceField(choices=("accept", "reject", "detach"))
    reason = serializers.CharField(max_length=4000)


def decisions(case):
    # FindingDecision already pins the occurrence, assignment, actor and monotonic
    # revision. Association events intentionally carry no technical verdict.
    return FindingDecision.objects.filter(client_id=case.client_id, authority__engagement=case,
        authority__action="reviewService", occurrence__engagement=case)


def inventory_index(case):
    hosts, addresses, ports = {}, defaultdict(set), defaultdict(dict)
    facts = current(AssetSource, case).filter(observation__reading__source="nmap")
    for row in facts.filter(field="address", observation__kind="host").select_related(
            "observation__reading__context","observation__batch").iterator():
        hosts[row.asset_id] = row.observation
        for key, value in row.observation.normalized.items():
            if key == "address" or key.startswith("address."):
                addresses[value].add(row.asset_id)
    for row in facts.filter(field="port",service_id__isnull=False).select_related(
            "observation","service").order_by("observation__ordinal","pk").iterator():
        ports[row.asset_id].setdefault((row.service.port,row.service.transport),row)
    return hosts, addresses, ports


def result_facts(case):
    return citations(case).filter(field="matched-at", observation__reading__source="nuclei",
        occurrence__engagement=case, occurrence__finding__client_id=case.client_id,
        occurrence__finding__archived_at=None)


def proposals(case, *, asset=None, finding=None, approved_only=False):
    """A repeated line is one proposal per occurrence and host, never a second claim."""
    events = decisions(case)
    facts = result_facts(case)
    if finding:
        events = events.filter(finding_id=finding)
        facts = facts.filter(occurrence__finding_id=finding)
    last = {r.occurrence_id:r for r in events.select_related("authority").order_by(
        "occurrence_id","-revision").distinct("occurrence_id")}
    if approved_only:
        ids = [pk for pk,r in last.items() if r.after_values["state"]=="accepted"]
        if not ids:
            return
        facts = facts.filter(occurrence_id__in=ids)
    hosts, addresses, ports = inventory_index(case)
    if not hosts or (asset and asset not in hosts):
        return
    # Keep distinct claims at different paths separate. A conflicting duplicate
    # or several matching hosts must never select whichever row loaded first.
    groups = defaultdict(list)
    for fact in facts.select_related("observation__reading__context","observation__batch",
            "occurrence__finding").order_by("observation__ordinal","pk").iterator():
        groups[fact.occurrence_id].append(fact)
    for occurrence, group in groups.items():
        fact = group[0]
        result, item = fact.observation, fact.occurrence.finding
        data = result.normalized
        ip, transport = data.get("ip",""), data.get("transport","")
        port = int(data.get("port",0))
        related = addresses.get(ip,set())
        if asset and asset not in related:
            continue
        inconsistent = any(any(f.observation.normalized.get(k)!=data.get(k)
            for k in ("ip","port","transport","matched-at")) for f in group[1:])
        for target in ([asset] if asset else related):
            host = hosts[target]
            service = ports[target].get((port,transport))
            reason = service_basis(host.normalized, service.observation.normalized if service else None,
                data,host.batch,result.batch)
            if not transport or (not service and any(p==port for p,_ in ports[target])):
                reason = "transport"
            if len(related)>1 or inconsistent:
                reason = "ambiguous"
            if approved_only and reason!="eligible":
                continue
            # Pinned to both active interpretations. Reapplying an older reading
            # after a change also invalidates a previously accepted association.
            stamp = [case.pk,case.scope_version_id,occurrence,host.pk,host.reading.context.version,
                     service.pk if service else None,service.service.version if service else None,
                     *((f.observation_id,f.observation.reading.context.version) for f in group)]
            token = sha256(json.dumps(stamp,default=str,separators=(",",":")).encode()).hexdigest()
            event = last.get(occurrence)
            if not event or event.after_values["token"]!=token or reason!="eligible":
                event = None
            state = event.after_values["state"] if event else reason
            if approved_only and state!="accepted":
                continue
            yield fact.pk, dict(finding_id=item.pk, occurrence_id=occurrence, version=item.version,
                title=data.get("info.name",data["template-id"]), asset_id=target,
                service_id=service.service_id if service else None, token=token, state=state,
                address=ip, port=port or None, transport=transport or None,
                host_observation=host.pk, inventory_observation=service.observation_id if service else host.pk,
                result_observation=result.pk, inventory_path=(service.observation if service else host).locator["path"],
                result_path=result.locator["path"], inventory_time=host.batch.observed_at,
                result_time=result.batch.observed_at, decision_id=event.pk if event else None,
                reason=event.reason if event else None, actor_id=event.authority.actor_id if event else None)


def approved(case):
    return {row["occurrence_id"]:row for _,row in proposals(case,approved_only=True)}


def record(case, left, body, authority):
    match = next((row for _,row in proposals(case,finding=left.pk) if row["token"]==body["token"]),None)
    if not match:
        raise Denied("version_conflict",409,version=left.version)
    action = body["action"]
    allowed = {"accept":{"eligible","detached","rejected"}, "reject":{"eligible","detached"},
               "detach":{"accepted"}}
    if match["state"] not in allowed[action]:
        raise Denied("invalid_transition",409)
    after = {k:str(match[k]) for k in ("asset_id","service_id","host_observation",
                                       "inventory_observation","result_observation","token")}
    after["state"] = {"accept":"accepted","reject":"rejected","detach":"detached"}[action]
    bump(left)
    return FindingDecision.objects.create(finding=left,client_id=case.client_id,
        occurrence_id=match["occurrence_id"],authority=authority,revision=left.version,reason=body["reason"],
        before_values={"state":match["state"]},after_values=after)


def grouped_endpoints(case, associations):
    """Collapse only fully attributed endpoint records, retaining their original source IDs."""
    if not associations:
        return {}
    targets = defaultdict(set)
    attributed = {pk:row["asset_id"] for pk,row in associations.items()}
    by_observation = dict(result_facts(case).values_list("observation_id","occurrence_id"))
    for source, obs in current(AssetSource,case).filter(field="matched-at",
            asset__kind="endpoint").values_list("asset_id","observation_id"):
        targets[source].add(attributed.get(by_observation.get(obs)))
    # Keep an endpoint with its own documented edges visible, so grouping
    # cannot remove independently sourced topology from the map or report.
    for left,right in active_relations(case).values_list("relation__from_asset_id","relation__to_asset_id"):
        targets.pop(left,None)
        targets.pop(right,None)
    return {pk:next(iter(ids)) for pk,ids in targets.items() if len(ids)==1 and None not in ids}
