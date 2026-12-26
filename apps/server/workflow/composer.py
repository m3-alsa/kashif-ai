"""Draft-only Workflow boundary. No job, file access or delivery side effect."""
from uuid import uuid4

from django.db import connection
from django.db.models import Max, Prefetch

from access.api.inputs import identifier, json_body
from access.mandates import found, visible
from access.models import Assignment, Client, Engagement
from access.services import Denied, recorded_write, require_version
from evidence.models import ProfileVersion, ReaderProfile, Receipt
from evidence.reader import TYPES
from .draft_input import PREVIEWS
from .draft_input import check_pin, parse
from .models import Dependency, Operation, Task

WRITES = {"createTask", "replaceTask"}


def check_period(request, live, case):
    if "X-Period-ID" in request.headers:
        if identifier(request, "X-Period-ID") != getattr(case, "period", live.id):
            raise Denied("forbidden")


def assignment(actor, period):
    """Re-authorize request receipts against the current interval, including after reassignment."""
    if actor.role != "analyst" or not visible(actor).filter(period=period).exists():
        raise Denied("forbidden")
    return Assignment.objects.get(id=period, account=actor)


def tasks(case):
    # Keep the three-query snapshot consistent with the writer's task lock.
    return Task.objects.select_for_update().filter(engagement=case).prefetch_related(
        Prefetch("operation_set", queryset=Operation.objects.order_by("position").select_related(
            "profile_version__profile")), Prefetch("dependency_set", queryset=Dependency.objects.order_by("id")))


def listing(request, live, pk):
    case = found(visible(request.actor), pk=pk)
    check_period(request, live, case)
    return tasks(case), project


def detail(request, live, pk):
    case = found(visible(request.actor), task__pk=pk)
    check_period(request, live, case)
    request.target = found(tasks(case), pk=pk)
    return project(request.target)


def project(task, *, saved=False):
    """Map public draft keys separately from database IDs. Never resolve preview IDs to evidence."""
    metadata = task.summary["draft_rows"]
    rows, issues = [], []
    for index, op in enumerate(task.operation_set.all()):
        item = metadata[str(op.pk)]
        row = dict(row_id=item["row_id"], operation_id=op.pk)
        rows.append(row)
        if not saved:
            row.update(version=op.version, source=op.source, profile_version_id=op.profile_version_id,
                       inputs=item["inputs"], overrides=[dict(key=k,value=v) for k,v in op.overrides.items()])
            continue
        pin = op.profile_version
        if not pin:
            problem = ("profile_required", "profile_version_id", "Choose a reader revision.")
        elif pin.state != "published" or not pin.profile.active:
            problem = ("review_required", "profile_version_id", "Review this unavailable revision.")
        elif not item["inputs"]:
            problem = ("input_required", "inputs", "Link an evidence receipt.")
        else:
            continue
        code, field, message = problem
        issues.append(dict(code=code, row_id=row["row_id"], path=f"/rows/{index}/{field}", message=message))
    base = dict(id=task.pk, version=task.version, rows=rows)
    if saved:
        if not rows:
            issues.append(dict(code="empty", path="/rows", message="Add an operation."))
        return dict(base, issues=issues)
    edges = [dict(consumer=metadata[str(edge.consumer_operation_id)]["row_id"],
                  provider=metadata[str(edge.provider_operation_id)]["row_id"],
                  required_output_role=edge.required_output_role) for edge in task.dependency_set.all()]
    return dict(base, number=task.number, name=task.name, state=task.state, policy=task.policy, dependencies=edges)


def save_graph(actor, case, pk, version, body):
    rows, edges = parse(body)
    # Resolve every reference in the same engagement. Preview keys can only be simulated.
    references = {item["receipt_id"] for row in rows.values() for item in row["inputs"]}
    media = {str(r.pk):r.media_type for r in Receipt.objects.filter(engagement=case,pk__in=references)}
    for i, row in enumerate(rows.values()):
        for item in row["inputs"]:
            ref = item["receipt_id"]
            if ref != PREVIEWS.get(row["source"]) and media.get(ref) != TYPES[row["source"]]:
                raise Denied("invalid", 422, field=f"rows/{i}/inputs")
    fields = dict(name=body["name"].strip(), policy=body["policy"])
    previous = {}
    if pk:
        task = found(Task.objects.select_for_update(), pk=pk, engagement=case)
        require_version(task, version)
        if task.state != "draft":
            raise Denied("invalid_transition", 409)
        for op in Operation.objects.filter(task=task):
            previous[task.summary["draft_rows"][str(op.pk)]["row_id"]] = op
        task.version += 1
        task.name, task.policy = fields["name"], fields["policy"]
    else:
        # The parent engagement lock serializes allocation even when there are no tasks.
        last = Task.objects.filter(engagement=case).aggregate(last=Max("number"))["last"]
        task = Task(engagement=case, creator=actor, number=(last or 0)+1, **fields)

    ids = {r["profile_version_id"] for r in rows.values()} - {None}
    versions = ProfileVersion.objects.filter(pk__in=ids)
    # Publications also take the reader lock first. Re-read revisions after acquiring it.
    readers = ReaderProfile.objects.filter(pk__in=versions.values("profile_id"))
    list(readers.order_by("pk").select_for_update())
    pins = {str(p.pk):p for p in versions.select_related("profile")}
    for index, (key, row) in enumerate(rows.items()):
        if row["profile_version_id"]:
            check_pin(row, pins.get(row["profile_version_id"]), previous.get(key), index)

    # Preallocate IDs so both FK endpoints and metadata are written with one task version step.
    prior = task.summary["draft_rows"] if pk else {}
    mapped = {key:previous[key].pk if key in previous else uuid4() for key in rows}
    task.summary = {"draft_rows":{str(mapped[key]):dict(row_id=key, inputs=row.pop("inputs"))
                                   for key,row in rows.items()}}
    task.save()
    # Keep unchanged links and operation versions intact on policy-only updates.
    remaining = {(mapped[child],mapped[parent]) for child,parent in edges}
    affected, obsolete = set(), []
    for edge in Dependency.objects.filter(task=task):
        pair = (edge.consumer_operation_id, edge.provider_operation_id)
        if pair in remaining:
            remaining.remove(pair)
        else:
            obsolete.append(edge.pk)
            affected.add(pair[0])
    affected.update(child for child, _ in remaining)
    Dependency.objects.filter(pk__in=obsolete).delete()
    Operation.objects.filter(task=task).exclude(pk__in=mapped.values()).delete()
    new, changed = [], []
    for pos, (key, row) in enumerate(rows.items(), 1):
        op = previous.get(key)
        if not op:
            new.append(Operation(id=mapped[key], task=task, engagement=case, position=pos, **row))
        else:
            if (op.pk not in affected and op.position == pos and op.source == row["source"]
                    and op.overrides == row["overrides"]
                    and (str(op.profile_version_id) if op.profile_version_id else None) == row["profile_version_id"]
                    and prior[str(op.pk)] == task.summary["draft_rows"][str(op.pk)]):
                continue
            op.position, op.source, op.overrides = pos, row["source"], row["overrides"]
            op.profile_version_id = row["profile_version_id"]
            op.version += 1
            changed.append(op)
    # Defer only the display-order constraint. Check it again before returning to the caller.
    with connection.cursor() as cursor:
        cursor.execute("SET CONSTRAINTS k_operation_uq1 DEFERRED")
        Operation.objects.bulk_create(new)
        Operation.objects.bulk_update(changed, ["position","source","overrides","profile_version","version"])
        cursor.execute("SET CONSTRAINTS k_operation_uq1 IMMEDIATE")
    Dependency.objects.bulk_create([Dependency(task=task, consumer_operation_id=child,
        provider_operation_id=parent, required_output_role="@complete") for child,parent in remaining])
    if not visible(actor).filter(pk=case.pk, period=case.period).exists():
        raise Denied("forbidden")
    return task


def write(request, live, action, pk, version):
    """Lock in mandate order and check authority before consulting the idempotency receipt."""
    actor = request.actor
    creating = action == "createTask"
    lookup = {"pk":pk} if creating else {"task__pk":pk}
    initial = found(visible(actor), **lookup)
    found(Client.objects.select_for_update(), pk=initial.client_id)
    found(Engagement.objects.select_for_update(), pk=initial.id)
    case = found(visible(actor), **lookup)
    check_period(request, live, case)
    period = found(Assignment.objects.select_for_update(), pk=case.period, account=actor)
    body = json_body(request)
    result = recorded_write(request, period, action, identifier(request,"Idempotency-Key"), version,
                            body, Task, lambda: save_graph(actor,case,None if creating else pk,version,body))
    if isinstance(result, Denied):
        return result
    request.target = found(tasks(case), pk=result.pk)
    return project(request.target, saved=True)
