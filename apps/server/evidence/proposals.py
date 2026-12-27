"""Analyst mappings are scoped to one assignment. A manager creates a new reader on approval."""
from access.api.inputs import identifier, json_body, number
from access.mandates import found, require, visible
from access.models import Assignment
from access.services import Denied, recorded_write, require_version
from .contracts import validate
from .mapped import MEDIA
from .models import ReaderProposal
from .services import change, decide

AUTHOR = {"createReaderProposal","editReaderProposal"}
REVIEW = "reviewReaderProposal"


def view(row):
    return dict(id=row.pk,assignment_id=row.assignment_id,engagement_id=row.assignment.engagement_id,
                source=row.source,settings=row.settings,state=row.state,reason=row.reason,
                published_id=row.published_id,version=row.version)


def listing(actor):
    rows = ReaderProposal.objects.select_related("assignment")
    if actor.role=="manager":
        return rows.exclude(state="draft"),view
    if actor.role!="analyst":
        raise Denied("forbidden")
    return rows.filter(assignment__account=actor,assignment_id__in=visible(actor).values("period")),view


def review(actor,pk,data,version):
    row = found(ReaderProposal.objects.select_for_update(),pk=pk)
    require_version(row,version)
    require(row.state=="submitted")
    author = row.assignment.account
    if (actor.role!="manager" or actor.pk==author.pk or not author.is_active or author.role!="analyst"
            or not visible(author).filter(period=row.assignment_id).exists()):
        raise Denied("forbidden")
    if data["decision"]=="return":
        return change(row,state="returned",reason=data["reason"])
    # Never retire a manager's existing publication as a side effect of accepting a proposal.
    validated = validate(row.source,row.settings)
    reader = decide(actor,"createReader",None,dict(name=validated["defaults"]["tool"],
                    code="proposal-"+row.pk.hex,source=row.source),None)
    draft = decide(actor,"createProfile",reader.pk,row.settings,reader.version)
    published = decide(actor,"profileTransition",draft.pk,
                       dict(state="published",reason=data["reason"]),draft.version)
    return change(row,state="published",reason=data["reason"],published=published)


def write(request,live,action,pk):
    actor = request.actor
    body = json_body(request)
    key = identifier(request,"Idempotency-Key")
    creating = action=="createReaderProposal"
    version = None if creating else number(request.headers.get("X-Expected-Version",""),9007199254740991)
    if action==REVIEW:
        require(body.keys()=={"decision","reason"} and body["decision"] in ("return","publish"),"decision")
        reason = body["reason"]
        require(isinstance(reason,str) and 0<len(reason.strip())<=4000 and "\x00" not in reason
                and not any(0xd800<=ord(c)<=0xdfff for c in reason),"reason")
        # Keep the full explanation on the proposal. The audit stream only carries a short code.
        request.audit_reason = "reader_proposal_"+body["decision"]
        # Replays also must target a visible proposal, but do not require a still-pending decision.
        found(listing(actor)[0],pk=pk)

        def apply():
            return review(actor,pk,body,version)
    else:
        period = identifier(request,"X-Period-ID")
        case = found(visible(actor),period=period)
        live = Assignment.objects.get(pk=period,account=actor)
        if creating:
            require(case.pk==pk,"engagement")
        else:
            found(ReaderProposal.objects,pk=pk,assignment=live)
        require(body.keys()=={"settings","source","submit"} and type(body["submit"]) is bool,"submit")
        source = body["source"]
        require(isinstance(source,str) and source in MEDIA and source!="mapped_installed","source")
        validated = validate(source,body["settings"])
        if body["submit"]:
            require(validated["defaults"]["tool"].casefold()!="example tool","tool")

        def apply():
            state = "submitted" if body["submit"] else "draft"
            if creating:
                return ReaderProposal.objects.create(assignment=live,source=source,settings=body["settings"],state=state)
            row = found(ReaderProposal.objects.select_for_update(),pk=pk,assignment=live)
            require_version(row,version)
            require(row.state in ("draft","returned") and row.source==source)
            return change(row,settings=body["settings"],state=state)

    result = recorded_write(request,live,action,key,version,body,ReaderProposal,apply)
    if isinstance(result,Denied):
        return result
    request.target = result
    return view(result)
