"""Explicit API02 projections. Reading one edition never falls back to another."""
from django.db.models import Q
from rest_framework import serializers

from access.api.inputs import identifier, payload
from access.services import Denied, recorded_write
from knowledge import services
from knowledge.models import DictionaryEntry, DictionaryVersion


class Reason(serializers.Serializer):
    reason = serializers.CharField(max_length=4000)


class Term(serializers.Serializer):
    category = serializers.CharField(max_length=64)
    normalized_key = serializers.CharField(max_length=180)
    label = serializers.CharField(max_length=200)
    definition = serializers.CharField(max_length=4000)
    alias_of_id = serializers.UUIDField(required=False)


def edition(row):
    return {"id": row.pk, "revision": row.revision, "state": row.state, "version": row.version}


def entry(row):
    return {"id": row.pk, "category": row.category, "normalized_key": row.normalized_key,
            "label": row.label, "definition": row.definition, "alias_of_id": row.alias_of_id,
            "version": row.version}


def listing(actor, action, pk, term):
    visible = services.visible_to(actor)
    if action == "dictionaries":
        return visible, edition
    if not visible.filter(pk=pk).exists():
        raise Denied("not_found", 404)
    rows = DictionaryEntry.objects.filter(dictionary_version_id=pk)
    if term:
        rows = rows.filter(Q(label__icontains=term) | Q(category__icontains=term) |
                           Q(normalized_key__icontains=term) | Q(definition__icontains=term))
    return rows, entry


def write(request, live, action, pk, version):
    is_term = action in {"addEntry", "editEntry"}
    data = payload(request, action, Term if is_term else Reason)
    key = identifier(request, "Idempotency-Key")

    def apply():
        if action == "createDictionary":
            return services.create_draft(request.actor)
        if action == "publishDictionary":
            return services.publish(pk, version)
        return services.save_entry(pk, data, version, editing=action == "editEntry")

    result = recorded_write(request, live, action, key, version, data,
                            DictionaryEntry if is_term else DictionaryVersion, apply)
    if isinstance(result, Denied):
        return result
    request.target = result
    return entry(result) if is_term else edition(result)
