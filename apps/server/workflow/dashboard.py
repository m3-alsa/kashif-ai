"""Recent authorized work. Counts and links share the existing mandate boundary."""
from django.contrib.postgres.aggregates import StringAgg
from django.db.models import BooleanField, CharField, Count, F, Func, OuterRef, Q, Subquery, Value
from django.db.models.functions import Cast

from access.mandates import visible
from access.models import Account
from access.services import Denied, digest
from .draft_input import PREVIEWS
from .models import Task


GROUPS = {
    "draft": Q(state="draft"),
    "in_progress": Q(state__in=("queued", "running", "pausing", "paused", "waiting", "cancelling")),
    "completed": Q(state="completed"),
    "other": Q(state__in=("cancelled", "partial", "failed")),
}

# Legacy drafts store an object keyed by operation UUID. Match only receipt
# references under these keys, including drafts containing both kinds of input.
PREVIEW_PATH = "$.draft_rows.*.inputs[*].receipt_id ? (" + " || ".join(
    f'@ == "{receipt}"' for receipt in PREVIEWS.values()) + ")"


def scope(request):
    """Bind pagination to the whole current assignment set, even on transfer back."""
    status = request.GET.get("status", "all")
    if status != "all" and status not in GROUPS:
        raise Denied("invalid", 400)
    if request.actor.role == Account.Role.MANAGER:
        # Manager links use the session ID, already included in the cursor signature.
        return status
    periods = visible(request.actor).aggregate(
        ids=StringAgg(Cast("period", CharField()), delimiter=",", order_by="pk"))
    return digest("dashboard", status + "/" + (periods["ids"] or ""))


def listing(request, live):
    context = scope(request)
    cases = visible(request.actor)
    period = (Value(live.pk) if request.actor.role == Account.Role.MANAGER else
              Subquery(cases.filter(pk=OuterRef("engagement_id")).values("period")[:1]))
    preview = Func("summary", Value(PREVIEW_PATH), function="jsonb_path_exists",
                   template="%(function)s(%(expressions)s::jsonpath)", output_field=BooleanField())
    work = (Task.objects.filter(engagement__in=cases, summary__isnull=False)
            .exclude(summary__has_key="sample").filter(~preview))
    counts = work.aggregate(total=Count("pk"), **{
        key: Count("pk", filter=condition) for key, condition in GROUPS.items()
    })
    status = request.GET.get("status", "all")
    if status != "all":
        work = work.filter(GROUPS[status])
    # Select only the fields needed for navigation. Never fetch a graph per task.
    rows = work.only("id", "name", "number", "state", "created_at", "engagement_id").annotate(
        period_id=period, client_name=F("engagement__client__name"), engagement_name=F("engagement__name"))
    return rows, project, counts, counts["total" if status == "all" else status], context


def project(task):
    return dict(id=task.pk, name=task.name, number=task.number, state=task.state,
                created_at=task.created_at, period_id=task.period_id, engagement_id=task.engagement_id,
                client_name=task.client_name, engagement_name=task.engagement_name)
