"""Explicit projections for versioned knowledge. Only managers see raw row diffs."""
from django.utils.timezone import now
from rest_framework import serializers

from access.api.inputs import identifier, payload
from access.mandates import bump, found, require
from access.services import Denied, recorded_write, require_version
from knowledge import imports, deadlines
from knowledge.models import (DictionaryEntry, DictionaryProposal, KnowledgeBatch,
                              KnowledgeRow, ReferenceRevision)
from knowledge.services import lock_catalog

PAGES = {"policies", "proposals", "imports", "importRows", "revisions"}
CREATES = {"policy","propose", "previewImport"}
VERSIONED = {"decideProposal", "applyImport"}


class Suggestion(serializers.Serializer):
    label = serializers.CharField(max_length=200)
    category = serializers.CharField(max_length=64)
    description = serializers.CharField(max_length=4000)


class Review(serializers.Serializer):
    state = serializers.ChoiceField(choices=("accepted", "merged", "rejected"))
    entry_id = serializers.UUIDField(required=False)
    reason = serializers.CharField(max_length=4000)


class ImportDecision(serializers.Serializer):
    action = serializers.ChoiceField(choices=("apply", "cancel", "reverse"))
    sha256 = serializers.RegexField(r"^[a-f0-9]{64}$")
    reason = serializers.CharField(max_length=4000)
    acknowledge_exclusions = serializers.BooleanField(required=False)
    preserve_newer = serializers.BooleanField(required=False)


def proposal(row):
    return dict(id=row.pk, label=row.label, category=row.category, description=row.description,
                state=row.state, version=row.version, reason=row.reason, entry_id=row.entry_id)


def batch(row):
    data = {field:getattr(row,field) for field in (
        "id","version","sha256","source","source_release","state","total","created_at",
        "additions","updates","duplicates","rejected")}
    return dict(**data, filename=row.metadata["filename"], columns=row.metadata["columns"],
                reversed_count=row.metadata.get("reverse_count"))


def change(row):
    before = row.diff["before"] or {}
    after = row.diff["after"]
    locator = "line "+str(row.diff["line"])
    differences = [dict(field=k, before=before.get(k), after=after.get(k), locator=locator)
                   for k in sorted(before.keys() | after.keys()) if before.get(k)!=after.get(k)]
    return dict(ordinal=row.ordinal, external_key=row.external_key, disposition=row.disposition,
                diff=differences, reason=row.reason)


def reference(row):
    return dict(id=row.pk, source=row.source, external_key=row.external_key, revision=row.revision,
                action=row.action, values=[dict(key=k,value=v) for k,v in sorted(row.data.items())])


def listing(request, action, pk):
    if action == "policies":
        request.target = found(deadlines.Client.objects.all(),pk=pk)
        return deadlines.DeadlinePolicy.objects.filter(client_id=pk), deadlines.view
    if action == "proposals":
        rows = DictionaryProposal.objects.all()
        if request.actor.role != "manager":
            rows = rows.filter(proposer=request.actor)
        return rows, proposal
    if action == "imports":
        return KnowledgeBatch.objects.all(), batch
    if action == "importRows":
        request.target = found(KnowledgeBatch.objects.all(), pk=pk)
        rows = KnowledgeRow.objects.filter(batch_id=pk)
        status = request.GET.get("q")
        if status == "newer":
            require(request.target.state == "applied")
            rows = rows.filter(disposition__in=["add","update"], external_key__in=imports.newer_keys(request.target))
        elif status:
            require(status in ("add", "update", "reject", "duplicate"), "q")
            rows = rows.filter(disposition=status)
        return rows, change
    rows = ReferenceRevision.objects.all()
    if term := request.GET.get("q"):
        rows = rows.filter(external_key__icontains=term.strip())
    return rows, reference


def decide_proposal(actor, pk, version, body):
    lock_catalog()
    row = found(DictionaryProposal.objects.select_for_update(), pk=pk)
    require_version(row, version)
    require(row.state == "pending")
    require(("entry_id" in body) == (body["state"] != "rejected"), "entry_id")
    if "entry_id" in body:
        entry = found(DictionaryEntry.objects.filter(dictionary_version__state__in=("draft","published")),
                      pk=body["entry_id"])
        require(entry.category == row.category, "entry_id")
    return bump(row, reviewer=actor, decided_at=now(), **body)


def write(request, live, action, pk, version):
    key = identifier(request, "Idempotency-Key")
    actor = request.actor
    if action == "policy":
        body = deadlines.read(request)
    elif action == "previewImport":
        body, data = imports.upload(request)
    else:
        schema = {"propose":Suggestion, "decideProposal":Review, "applyImport":ImportDecision}
        body = payload(request,action,schema[action])

    def apply():
        if action == "policy":
            return deadlines.approve(actor, pk, body)
        if action == "previewImport":
            return imports.preview(actor, body, data)
        if action == "applyImport":
            return imports.decide(actor, pk, version, body)
        if action == "propose":
            return DictionaryProposal.objects.create(proposer=actor, **body)
        return decide_proposal(actor, pk, version, body)

    model, project = ((KnowledgeBatch, batch) if action in {"previewImport","applyImport"}
                      else (DictionaryProposal, proposal))
    if action == "policy":
        model, project = deadlines.DeadlinePolicy, lambda row: dict(id=row.pk)
    result = recorded_write(request, live, action, key, version, body, model, apply)
    if isinstance(result, Denied):
        return result
    request.target = result
    return project(result)
