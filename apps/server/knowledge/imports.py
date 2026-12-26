"""Manager-only CSV staging. Application and compensation share a source lock."""
from collections import Counter
from hashlib import sha256
import re

from django.db import connection
from django.utils.timezone import now

from access.mandates import bump, found, require
from access.services import Denied, require_version
from .csv_preview import MAX_BYTES, compare_rows, inspect_csv
from .models import KnowledgeBatch as Batch, KnowledgeRow as Row, ReferenceRevision as Revision


def upload(request):
    """Bound bytes before decoding. Keep sanitized metadata and normalized rows only."""
    if request.content_type != "multipart/form-data":
        raise Denied("unsupported_format", 415)
    require(set(request.POST) == {"source","source_release"} and
            all(len(values)==1 for _,values in request.POST.lists()) and
            set(request.FILES)=={"file"} and len(request.FILES.getlist("file"))==1, "file")
    file = request.FILES["file"]
    release = request.POST["source_release"].strip()
    require(request.POST["source"] == "KEV" and re.fullmatch(r"[A-Za-z0-9._-]{1,64}",release), "source")
    require(file.name.lower().endswith(".csv"),"file")
    data = file.read(MAX_BYTES + 1)
    if len(data)>MAX_BYTES:
        raise Denied("too_large",413)
    name = re.sub(r"[^\w. -]", "_", file.name)[:160]
    return dict(source="KEV",source_release=release,sha256=sha256(data).hexdigest(),name=name), data


def heads(source, keys):
    """Latest revision, including withdrawals. A missing key has no prior version."""
    rows = Revision.objects.filter(source=source, external_key__in=keys).order_by(
        "external_key","-revision").distinct("external_key")
    return {row.external_key:row for row in rows}


def preview(actor, body, data):
    try:
        records = inspect_csv(data)
    except ValueError:
        raise Denied("invalid",422,field="file") from None
    prior = heads(body["source"],{key for _,key,_,error in records if not error})
    rows = compare_rows(records,{key:r.data for key,r in prior.items() if r.action!="withdraw"})
    counts = Counter(row["disposition"] for row in rows)
    metadata = dict(filename=body["name"], encoding="UTF-8", delimiter=",", columns=list(records[0][2]))
    batch = Batch.objects.create(imported_by=actor, source=body["source"], source_release=body["source_release"],
        sha256=body["sha256"], total=len(records), additions=counts["add"], updates=counts["update"],
        duplicates=counts["duplicate"], rejected=counts["reject"], metadata=metadata)
    pending = []
    for item in rows:
        # A repeated large value must not multiply a previous payload across all its duplicates.
        if item["disposition"] in ("reject","duplicate"):
            item["before"] = None
        previous = prior.get(item["external_key"])
        diff = {k:item.pop(k) for k in ("before","after","line")}
        diff["prior"] = str(previous.pk) if previous else None
        pending.append(Row(batch=batch, diff=diff, **item))
    Row.objects.bulk_create(pending, batch_size=250)
    return batch


def published(batch):
    return Revision.objects.filter(batch=batch, action="publish").select_related("previous")


def newer_keys(batch):
    originals = dict(published(batch).values_list("external_key","pk"))
    return sorted(k for k,r in heads(batch.source,originals).items() if originals[k]!=r.pk)


def plan(batch, action, body):
    """Revalidate the entire preview or compensate only revisions still at the head."""
    if action=="apply":
        if batch.rejected or batch.duplicates:
            require(body.get("acknowledge_exclusions"), "acknowledge_exclusions")
        rows = list(Row.objects.filter(batch=batch).exclude(disposition="reject"))
        latest = heads(batch.source, {row.external_key for row in rows})
        for row in rows:
            prior = latest.get(row.external_key)
            require(row.diff["prior"]==(str(prior.pk) if prior else None))
            if row.disposition in ("add","update"):
                yield row.external_key, prior, "publish", row.diff["after"]
    else:
        originals = list(published(batch))
        latest = heads(batch.source,{r.external_key for r in originals})
        for row in originals:
            if latest[row.external_key].pk != row.pk:
                require(body.get("preserve_newer"))
                continue
            previous = row.previous
            if previous and previous.action!="withdraw":
                yield row.external_key, row, "restore", previous.data
            else:
                yield row.external_key, row, "withdraw", {}


def decide(actor, pk, version, body):
    """Caller owns the transaction. Serializing publications protects even new keys."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(82001)")
    batch = found(Batch.objects.select_for_update(), pk=pk)
    require_version(batch, version)
    action = body["action"]
    require(batch.state == ("applied" if action=="reverse" else "preview"))
    require(body["sha256"] == batch.sha256, "sha256")
    stamp = now()
    state = {"apply":"applied","reverse":"reversed","cancel":"cancelled"}[action]
    decisions = dict(batch.metadata)
    extra = {}
    if action!="cancel":
        changes = [Revision(batch=batch, source=batch.source, external_key=k, previous=prior,
            revision=prior.revision+1 if prior else 1, action=kind, data=values, published_at=stamp)
            for k,prior,kind,values in plan(batch,action,body)]
        if action=="apply":
            require(len(changes)==batch.additions+batch.updates)
            extra.update(applied_at=stamp, applied_by=actor)
        Revision.objects.bulk_create(changes, batch_size=250)
        decisions[action+"_count"] = len(changes)
    decisions[action] = dict(actor=str(actor.pk), at=stamp.isoformat(), **body)
    return bump(batch, state=state, metadata=decisions, **extra)
