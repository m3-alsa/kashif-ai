"""One transaction binds a saved graph to immutable evidence and queues one coordinator."""
from datetime import timedelta
from graphlib import CycleError, TopologicalSorter

from access.api.inputs import identifier, json_body, number
from access.mandates import bump, found, require
from access.models import Assignment, Client, DecisionContext, Engagement, RequestRecord
from access.services import Denied, recorded_write, require_version
from evidence.contracts import canonical
from evidence.custody import vault
from evidence.models import OperationInput, ReadingContext, Receipt, WorkingCopy
from evidence.readings import eligible
from . import jobs, sample
from .draft_input import check_pin
from .interventions import authorized, get_task
from .models import Job, Task

POLICIES = {
    "wait": "Pause at a safe point for a decision if a reading fails.",
    "continue_independent": "Continue independent rows. Hold dependent rows on failure.",
    "stop_remaining": "Stop the remaining rows on failure.",
}


def inspect_graph(task, rows):
    """Preview never reserves work. Confirmation repeats every check under the writer lock."""
    issues, pins, graph = [], [], TopologicalSorter()
    if task.state != "draft":
        raise Denied("invalid_transition", 409)
    if not rows:
        issues.append(dict(code="empty", path="/rows", message="Add an operation."))
    metadata = task.summary["draft_rows"]
    checked = {}
    for index, op in enumerate(rows):
        graph.add(op.pk)
        item = metadata[str(op.pk)]
        pin = op.profile_version
        def block(code, field, message):
            issues.append(dict(code=code, path=f"/rows/{index}/{field}", row_id=item["row_id"], message=message))

        if not pin or pin.state != "published" or not pin.profile.active:
            block("review_required", "profile_version_id", "Choose an active, published reader revision.")
            continue
        if len(item["inputs"]) != 1:
            block("input_required", "inputs", "Choose a saved receipt.")
            continue
        ref = item["inputs"][0]["receipt_id"]
        if ref not in checked:
            receipt = Receipt.objects.filter(pk=ref, engagement_id=task.engagement_id).first()
            copy = WorkingCopy.objects.filter(receipt_id=ref, state="ready").order_by("-ordinal").first()
            ready = bool(receipt and copy and copy.sha256 == receipt.sha256)
            if ready:
                store = vault()
                ready = all(store.inspect(kind, obj.storage_key, receipt.sha256)[0] == "verified"
                            for kind, obj in (("original",receipt), ("working",copy)))
            checked[ref] = receipt, ready
        receipt, ready = checked[ref]
        if not ready:
            block("input_required", "inputs", "Choose an original with a verified working copy.")
            continue
        try:
            eligible(pin, receipt)
            check_pin(dict(source=op.source, overrides=op.overrides), pin, None, index)
        except Denied:
            block("review_required", "inputs", "Check the file format, size and permitted settings.")
            continue
        pins.append(dict(operation_id=str(op.pk), operation_version=op.version,
                         profile_version_id=str(pin.pk), profile_revision=pin.revision, receipt_ids=[ref]))
    for edge in task.dependency_set.all():
        graph.add(edge.consumer_operation_id, edge.provider_operation_id)
        if edge.required_output_role != "@complete":
            issues.append(dict(code="dependency", path="/dependencies", message="Unsupported output role."))
    try:
        graph.prepare()
    except CycleError:
        issues.append(dict(code="dependency", path="/dependencies", message="Circular dependency."))
    return dict(task_id=task.pk, version=task.version, pins=None if issues else pins, issues=issues,
                policy_effect=POLICIES[task.policy])


def decide(request, live, action, pk):
    actor = request.actor
    case = authorized(request, live, get_task(actor, action, pk).engagement_id)
    if action == "confirmTask":
        found(Client.objects.select_for_update(), pk=case.client_id)
        found(Engagement.objects.select_for_update(), pk=case.pk)
        case = authorized(request, live, case.pk)
    task = found(Task.objects.select_for_update(), pk=pk, engagement=case)
    request.target = task
    rows = list(task.operation_set.select_related("profile_version__profile").order_by("position"))
    if action == "preflight":
        return inspect_graph(task, rows)

    period = found(Assignment.objects.select_for_update(), pk=case.period, account=actor)
    version = number(request.headers.get("X-Expected-Version",""), 9007199254740991)
    key = identifier(request, "Idempotency-Key")
    body = json_body(request)
    require(body.keys() == {"pins"} and isinstance(body["pins"], list), "pins")

    def commit():
        require_version(task, version)
        preview = inspect_graph(task, rows)
        # Compare JSON types strictly (true and 1 must never be interchangeable).
        if preview["issues"] or canonical(body["pins"]) != canonical(preview["pins"]):
            raise Denied("version_conflict", 409, version=task.version)
        record = RequestRecord.objects.get(actor=actor, action=action, period_key=period.pk, request_key=key)
        stamp = jobs.now()
        context = DecisionContext.objects.create(client_id=case.client_id, engagement=case,
            assignment=period, scope_version_id=case.scope_version_id, actor=actor, actor_role=actor.role,
            authorization_id=case.scope_version.authorization_id, action=action, decided_at=stamp)
        request.decision_context_id = context.pk
        for op, pin in zip(rows, preview["pins"], strict=True):
            link = OperationInput.objects.create(operation=op, engagement=case, role="primary",
                receipt_id=pin["receipt_ids"][0], accepted_at=stamp)
            ReadingContext.objects.create(input_id=link.pk, receipt_id=link.receipt_id, engagement=case)
            bump(op, state="queued", effective_values={**op.profile_version.defaults, **op.overrides})
        bump(task, state="queued", confirmation_id=context.pk, confirmed_at=stamp,
             summary={**task.summary, "accepted_version":version+1})
        root = Job.objects.create(engagement_id=case.pk, owner_ref=task.pk, owner_type=sample.EVIDENCE,
                                  queue=sample.QUEUE, effect_key=task.pk, request_id=record.pk)
        sample.record(root, "queued", "evidence_accepted", delay=timedelta())
        authorized(request, live, case.pk)
        return task

    result = recorded_write(request, period, action, key, version, body, Task, commit)
    if isinstance(result, Denied):
        return result
    root = Job.objects.get(owner_type=sample.EVIDENCE, owner_ref=task.pk)
    return dict(task_id=result.pk, state="queued", version=result.summary["accepted_version"], jobs=[root.pk])
