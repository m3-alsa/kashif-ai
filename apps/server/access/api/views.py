"""Same-origin D03.1 routes. Keep Django CSRF middleware active even before login."""
import json
from pathlib import Path
from uuid import UUID, uuid4

from django.core import signing
from django.core.exceptions import ValidationError
from django.db import DatabaseError, transaction
from django.db.models import Count, F, Q
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.debug import sensitive_post_parameters

from evidence import api as readers, files, readings, proposals as reader_proposals
from findings import inventory, comparison, queries, decisions, paging
from workflow import composer, confirmation, dashboard, interventions, operation_view
from remediation import risks, verification
from reviews import api as reviews, reports, assistance, delivery, mcp
from knowledge.api import catalog, views as dictionary
from operations import inbox
from operations.models import AuditEvent
from operations import backups, components
from operations.records import access_event
from access import services
from access.models import Account, RequestRecord
from access.services import Denied
from . import engagements, workspace, imports
from .inputs import identifier, number, payload


def stamp(value):
    return value.isoformat().replace("+00:00","Z") if value else None


def reply(ref, data, status=200):
    response = JsonResponse(data,status=status)
    response["Cache-Control"] = "private, no-store"
    response["X-Correlation-ID"] = str(ref)
    if status == 429:
        response["Retry-After"] = "60"
    return response


def failure(ref, exc):
    issues = []
    if exc.field:
        message = ("Training inputs and saved evidence cannot be mixed in one task."
                   if exc.issue == "mixed_inputs" else "Check this field.")
        issues.append(dict(code=exc.issue, path="/"+exc.field, message=message))
    data = dict(code=exc.code, correlation_id=str(ref), issues=issues,
                message=exc.code.replace("_"," ").capitalize()+".")
    if exc.version:
        data["current_version"] = exc.version
    return reply(ref,data,exc.status)


def csrf_failure(request, reason=""):
    return failure(uuid4(), Denied("csrf_failed"))


def account(user):
    return dict(id=user.id, login=user.login, role=user.role, display_name=user.display_name,
                version=user.version,is_active=user.is_active, phone=user.phone, email=user.email,
                digital_address=user.digital_address)


def session(user, live):
    return dict(user=dict(id=user.id, role=user.role,display_name=user.display_name,
                          version=user.version,must_change_password=user.must_change_password),
                period_id=live.id,expires_at=stamp(live.expires_at))


def audit_item(event):
    return dict(id=event.id,actor_id=event.actor_id,actor_name=event.actor_name,
                account_ref=event.object_ref if event.object_type=="account" else None,
                occurred_at=stamp(event.occurred_at),
                action=event.action,result=event.result,reason_code=event.reason_code)


def page(request, live, action, parent=None):
    """A signed keyset cursor cannot be reused under a different search or session."""
    accounts = action == "listAccounts"
    size = number(request.GET.get("limit","30"),100)
    term = request.GET.get("q","").strip()
    if "q" in request.GET and (not term or len(term)>120 or "\x00" in term):
        raise Denied("invalid",400)
    if action == "dashboard":
        rows, project, counts, total, term = dashboard.listing(request, live)
    elif action in backups.PAGES:
        rows,project = backups.listing(action,parent)
    elif action in risks.PAGES:
        rows, project, term = risks.listing(request,live,action,parent)
    elif action in delivery.PAGES:
        rows, project, term = delivery.listing(request,live,action,parent)
    elif action in assistance.PAGES:
        rows, project, term = assistance.listing(request,action,parent)
    elif action in reports.PAGES:
        rows, project, term = reports.listing(request,live,action,parent)
    elif action in reviews.PAGES:
        rows, project, term = reviews.listing(request,live,action,parent)
    elif action in catalog.PAGES:
        rows, project = catalog.listing(request, action, parent)
    elif action in queries.PAGES:
        rows, project, term = queries.read(request, live, action, parent)
        if action=="findings" and "order" in request.GET:
            return paging.ordered_page(request,live,rows,project,term,size)
    elif action in inventory.PAGES:
        rows, project, term = inventory.listing(request, live, action, parent, term)
    elif accounts:
        role, status = request.GET.get("role"), request.GET.get("status")
        if role is not None and role not in Account.Role.values:
            raise Denied("invalid",400)
        if status not in (None,"active","disabled"):
            raise Denied("invalid",400)
        # The summary covers the manager's directory. Only total and items follow filters.
        counts = Account.objects.aggregate(
            total=Count("pk"), active=Count("pk",filter=Q(is_active=True)),
            disabled=Count("pk",filter=Q(is_active=False)),
            **{key: Count("pk",filter=Q(role=key)) for key in Account.Role.values},
        )
        rows = Account.objects.all()
        if term:
            rows = rows.filter(Q(display_name__icontains=term) | Q(login__icontains=term) |
                               Q(phone__icontains=term) | Q(email__icontains=term) | Q(digital_address__icontains=term))
        if role:
            rows = rows.filter(role=role)
        if status:
            rows = rows.filter(is_active=status=="active")
        term = (term, role, status)
        project = account
    elif action == "alerts":
        rows, project = inbox.Alert.objects.all(), inbox.alert
    elif action == "notifications":
        rows, project = inbox.inbox(request.actor), inbox.notice
    elif action in operation_view.PAGES:
        rows, project = operation_view.listing(request, live, action, parent)
    elif action == "attempts":
        rows, project = interventions.attempts(request, live, parent)
    elif action == "tasks":
        rows, project = composer.listing(request, live, parent)
    elif action in readings.PAGES:
        rows, project = readings.listing(request, live, action, parent)
    elif action in files.PAGES:
        rows, project = files.listing(request, live, action, parent)
    elif action in components.PAGES:
        rows, project = components.listing(action, parent)
    elif action=="readerProposals":
        rows, project = reader_proposals.listing(request.actor)
    elif action in readers.PAGES:
        rows, project = readers.listing(request.actor, action, parent)
    elif action in engagements.PAGES:
        rows, project = engagements.listing(request.actor, live, action, parent, term)
    elif action == "audit":
        rows, project = AuditEvent.objects.annotate(actor_name=F("actor__display_name")), audit_item
        if "account_id" in request.GET:
            try:
                employee = UUID(request.GET["account_id"])
            except ValueError:
                raise Denied("invalid",400) from None
            # Include management actions on this account and actions taken by it.
            rows = rows.filter(Q(actor_id=employee) | Q(object_type="account",object_ref=employee))
            term = str(employee)
    else:
        rows, project = dictionary.listing(request.actor, action, parent, term)
    if action != "dashboard":
        total = rows.count()
    # A backfilled sample belongs at its measurement time, regardless of insertion order.
    # File records may share one timestamp. Observations have a unique ordinal
    # per reading, so pagination can follow source order even across bulk writes.
    by_line = action in ("importRows","snapshotItems","observations")
    order = "measured_at" if action == "measurements" else "created_at"
    # Reject old timestamp cursors after changing the observation sort key.
    cursor_action = "observations:ordinal" if action == "observations" else action
    scope = services.digest("cursor", json.dumps([str(live.pk),cursor_action,str(parent),term,size]))
    if "cursor" in request.GET:
        cursor = request.GET["cursor"]
        try:
            if len(cursor)>2048:
                raise ValueError
            date, pk = signing.loads(cursor, salt=scope, max_age=900)
            if by_line:
                rows = rows.filter(ordinal__gt=int(date))
            else:
                at = parse_datetime(date)
                rows = rows.filter(Q(**{order+"__lt":at}) | Q(**{order:at},pk__gt=pk))
        except (ValueError,signing.BadSignature):
            raise Denied("invalid_cursor",400) from None
    window = list(rows.order_by("ordinal" if by_line else "-"+order,"pk")[:size+1])
    after = None
    if len(window)>size:
        last = window[size-1]
        position = last.ordinal if by_line else stamp(getattr(last,order))
        after = signing.dumps([position,str(last.id)],salt=scope)

    data = dict(items=[project(row) for row in window[:size]], total=total,next_cursor=after)
    if accounts:
        data["counts"] = counts
    if action == "dashboard":
        if dashboard.scope(request) != term:
            raise Denied("forbidden")
        data["counts"] = counts
    return data


def handle(request, action, pk):
    if action == "csrf":
        return dict(csrf_token=get_token(request))
    if action == "mcpBridge":
        return mcp.bridge(request)
    if action in imports.CLIENT:
        return imports.client(request, action, pk)
    if action == "login":
        user, live = services.sign_in(request, **payload(request, action))
        request.target = user
        return session(user,live)
    needs_period = request.method != "GET" or action == "requestStatus"
    period = str(identifier(request,"X-Period-ID")) if needs_period else None
    assignment_writes = verification.WRITES | {'requestRisk'} | assistance.WRITES | reports.WRITES | reviews.WRITES | decisions.WRITES | {"confirmTask", "compareBatch"} | composer.WRITES | interventions.WRITES | files.WRITES | readings.WRITES
    assignment_writes = assignment_writes | reader_proposals.AUTHOR
    scoped_status = action == "requestStatus" and request.GET.get("action") in assignment_writes
    # Task commands use an assignment period. The session is still authenticated independently.
    export_actions = {"prepareFindingExport","downloadFindingExport"}
    scoped = scoped_status or action in assignment_writes or action in {"saveFindingViews","prepareReportPdf"} or action in export_actions
    actor, live = services.authorize(request, action, None if scoped else period)
    if action in mcp.MANAGE:
        return mcp.manage(request, live, action, pk)
    if action in imports.MANAGE:
        return imports.manage(request, live, action, pk)
    if action in {"prepareReportPdf","reportPdf"}:
        from reviews import pdf
        return pdf.issue(request,live,pk) if action=="prepareReportPdf" else pdf.download(request,live,pk)
    if action in export_actions:
        from findings.export_api import export
        return export(request,live,pk,action=="downloadFindingExport")
    if action in ("findingViews","saveFindingViews"):
        from findings.view_api import preferences
        return preferences(request,live,pk)
    if scoped_status:
        if request.GET["action"] in verification.WRITES:
            live = verification.member(actor,identifier(request,"X-Period-ID"),request.GET["action"])
        elif request.GET["action"]=="requestRisk":
            live = risks.owner(actor,identifier(request,"X-Period-ID"))
        elif request.GET["action"] in assistance.WRITES | reports.WRITES | {"review"}:
            live = reviews.reviewer_assignment(actor,identifier(request,"X-Period-ID"))
        else:
            live = composer.assignment(actor, identifier(request, "X-Period-ID"))
    if action=="readerExtensions":
        return readers.extension_catalog()
    if action=="readerProposals":
        return page(request,live,action,pk)
    if action in reader_proposals.AUTHOR or action==reader_proposals.REVIEW:
        return reader_proposals.write(request,live,action,pk)
    if action in ("preflight", "confirmTask"):
        return confirmation.decide(request, live, action, pk)
    if action == "operation":
        return operation_view.detail(request, live, pk)
    if action in backups.WRITES:
        return backups.write(request,live,action,pk)
    if action in backups.READS or action=="locations":
        return backups.read(action,pk)
    if action in verification.WRITES:
        return verification.write(request,live,action,pk)
    if action in risks.WRITES:
        return risks.write(request,live,action,pk)
    if action in delivery.WRITES:
        return delivery.write(request,live,action,pk)
    if action in delivery.READS:
        return delivery.read(request,live,action,pk)
    if action in assistance.WRITES:
        return assistance.write(request,action,pk)
    if action in reports.WRITES | reports.MANAGER:
        return reports.write(request,live,action,pk)
    if action in reports.READS:
        return reports.read(request,live,action,pk)
    if action in reviews.WRITES:
        return reviews.write(request,live,action,pk)
    if action in reviews.READS:
        return reviews.read(request,live,action,pk)
    if action in decisions.WRITES:
        return decisions.write(request, action, pk)
    if action == "compareBatch":
        return comparison.save(request, pk)
    if action in ("finding", "summary"):
        return queries.read(request, live, action, pk)
    if action in readings.PAGES | operation_view.PAGES | inventory.PAGES | queries.PAGES:
        return page(request, live, action, pk)
    if action in readings.WRITES or action in ("observation", "compareReading"):
        return readings.detail(request, live, action, pk)
    if action in components.DETAIL:
        return components.detail(request, live, action, pk)
    if action in (files.PAGES | components.PAGES):
        return page(request, live, action, pk)
    if action in files.WRITES:
        return files.write(request, live, action, pk)
    if action in ("receipt", "receiptFile"):
        return files.read(request, live, action, pk)
    if action in ("preferences","saveLayout"):
        return workspace.preferences(request,live)
    if action=="workspace":
        return workspace.snapshot(request,live,pk)
    if action in interventions.WRITES:
        return interventions.write(request, live, action, pk)
    if action in ("acknowledge","markRead"):
        return inbox.write(request,live,action,pk)
    if action in ("attempts","alerts","notifications","dashboard"):
        return page(request,live,action,pk)
    if action in interventions.READS:
        return interventions.read(request,live,action,pk)
    if action in composer.WRITES:
        expected = number(request.headers.get("X-Expected-Version",""),9007199254740991) if action == "replaceTask" else None
        return composer.write(request, live, action, pk, expected)
    if action == "task":
        return composer.detail(request, live, pk)
    if action == "tasks":
        return page(request, live, action, pk)
    version = None
    if action in (readers.VERSIONED | engagements.VERSIONED | catalog.VERSIONED) or action in ("changePassword","updateAccount","addEntry","editEntry","publishDictionary"):
        version = number(request.headers.get("X-Expected-Version",""),9007199254740991)
    if action == "session":
        return session(actor,live)
    if action in (catalog.VERSIONED | catalog.CREATES):
        return catalog.write(request,live,action,pk,version)
    if action in ("logout","changePassword"):
        change = payload(request,action)
        services.sign_out(request,actor,live,change,version)
        request.target = actor
        return {"signed_out":True}
    if action in (backups.PAGES | risks.PAGES | delivery.PAGES | assistance.PAGES | reports.PAGES | reviews.PAGES | readers.PAGES | catalog.PAGES):
        return page(request,live,action,pk)
    if action == "profile":
        return readers.detail(request,pk)
    if action in (readers.VERSIONED | readers.CREATES):
        return readers.write(request,live,action,pk,version)
    if action in engagements.WRITES:
        return engagements.write(request, live, action, pk, version)
    if action in ("engagement","scope"):
        return engagements.detail(request, live, action, pk)
    if action in engagements.PAGES or action in ("listAccounts","audit","dictionaries","entries"):
        return page(request,live,action,pk)
    if action in ("createDictionary","addEntry","editEntry","publishDictionary"):
        return dictionary.write(request,live,action,pk,version)
    if action == "trainingResults":
        from findings.training import SCENARIOS, exercise
        name = request.GET.get("exercise")
        if name not in SCENARIOS:
            raise Denied("invalid", 400)
        return exercise(name)
    if action == "contract":
        spec = Path(__file__).resolve().parents[4] / "docs/api/openapi.json"
        # A documented operation is not necessarily mounted on this server.
        from .urls import urlpatterns
        mounted = {(verb, name) for route in urlpatterns
                   for verb, name in route.default_args.get("actions", {}).items()}
        contract = json.loads(spec.read_text(encoding="utf8"))
        for methods in contract["paths"].values():
            for verb, operation in methods.items():
                if isinstance(operation, dict) and "operationId" in operation:
                    operation["x-mounted"] = (verb.upper(), operation["operationId"]) in mounted
        return contract
    if action == "requestStatus":
        operation = request.GET.get("action","")
        if not operation.strip() or len(operation)>80 or "\x00" in operation:
            raise Denied("invalid",400)
        record = RequestRecord.objects.filter(actor=actor,period_key=live.id,request_key=pk,action=operation).first()
        if not record:
            raise Denied("not_found",404)
        return dict(state=record.state,result_ref=record.result_ref,finished_at=stamp(record.finished_at))
    if action in ("createAccount","updateAccount"):
        key = identifier(request,"Idempotency-Key")
        result = services.account_write(request,live,action,key,version,payload(request,action),pk)
        if isinstance(result, Denied):
            return result
        request.target = result
        return account(result)
    raise Denied("not_found",404)


@sensitive_post_parameters()
def endpoint(request, actions, pk=None):
    ref = uuid4()
    action = actions.get(request.method)
    if not action:
        return failure(ref, Denied("invalid",405))
    query = {"trainingResults":{"exercise"},"reportFile":{"version_id"},"dashboard":{"limit","cursor","status"},
             "tasks":{"limit","cursor"}, "audit":{"limit","cursor","account_id"},
             "listAccounts":{"limit","cursor","q","role","status"},
             "dictionaries":{"limit","cursor"}, "entries":{"limit","cursor","q"},
             "attempts":{"limit","cursor"}, "events":{"after"}, "requestStatus":{"action"}}.get(action,set())
    if action=="reportPdf":
        query = {"version_id","sha256"}
    if action in ("alerts","notifications","readerProposals"):
        query = {"limit","cursor"}
    if action in (backups.PAGES | risks.PAGES | delivery.PAGES | assistance.PAGES | reports.PAGES | reviews.PAGES | catalog.PAGES | engagements.PAGES | readers.PAGES | files.PAGES | components.PAGES | readings.PAGES | operation_view.PAGES):
        query = {"limit","cursor"}
        if action=="reportTrace":
            query.update({"authorization_id","version_id"})
        if action in ("listClients","listEngagements","importRows","revisions"):
            query.add("q")
    if action in inventory.PAGES:
        query = {"limit", "cursor"}
        if action == "assets":
            query.add("q")
        if action in inventory.DETAILS:
            query.add("engagement_id")
    if action in queries.PAGES:
        query = {"limit", "cursor"}
    if action in queries.DETAILS:
        query.add("engagement_id")
    if action in ("findings", "summary"):
        query = query | queries.FILTERS
    if action=="findings":
        query.add("order")
    if set(request.GET)-query or any(len(values)!=1 for _,values in request.GET.lists()):
        return failure(ref,Denied("invalid",400))
    try:
        if action=="mcpBridge":
            mcp.prepare(request)
        if action=="prepareReportPdf":
            from reviews.pdf import prepare
            prepare(request,pk)
        with transaction.atomic():
            data = handle(request,action,pk)
            if isinstance(data, Denied):
                access_event(ref, action, "denied", request.actor, reason=data.code)
                return failure(ref, data)
            if action not in ("csrf","session") and not getattr(request,"replay",False):
                access_event(ref,getattr(request,"mcp_action",action),"allowed",getattr(request,"actor",None),getattr(request,"target",None),
                             reason=getattr(request, "audit_reason", None),
                             context_id=getattr(request, "decision_context_id", None))
            if action in ("receiptFile","reportFile","reportPdf","downloadFindingExport"):
                data["X-Correlation-ID"] = str(ref)
                return data
            created = action in (verification.CREATES | risks.CREATES | delivery.CREATES | catalog.CREATES | engagements.CREATES | readers.CREATES) or action in {
                "createReaderProposal", "newSchedule", "requestCorrection", "submitDraft", "review", "createBatch", "uploadReceipt", "compareBatch", "match", "enrich", "reviewService",
                "createAccount", "createDictionary", "addEntry", "createTask"}
            status = 202 if action in interventions.ACTIONS or action in ("backup","cleanup","restore","rediscover","applyCorrection","suggest","issueReport","confirmTask", "prepareCopy", "reinterpret") else 201 if created or action=="startSample" else 200
            response = reply(ref,data,status)
        return response
    except Denied as problem:
        error = problem
    except ValidationError:
        error = Denied("invalid",422)
    except (DatabaseError, OSError):
        error = Denied("unavailable",503)
    # An aborted login may have modified the in-memory session before rollback.
    request.session.modified = False
    if action != "session":
        try:
            access_event(ref, getattr(request,"mcp_action",action), "denied" if error.status<500 else "failed",
                         getattr(request,"actor",None),reason=error.code)
        except DatabaseError:
            return failure(ref,Denied("unavailable",503))
    return failure(ref,error)
