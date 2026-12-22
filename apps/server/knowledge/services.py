"""Glossary lifecycle. Every write runs inside the audited request transaction."""
from django.db import connection
from django.db.models import Max
from django.utils import timezone

from access.services import Denied, require_version
from .models import DictionaryEntry as Entry, DictionaryVersion as Edition

State = Edition.State


def visible_to(actor):
    """Keep a retired edition readable only while an authorized engagement pins it."""
    from django.db.models import Q
    from access.mandates import visible

    editions = Edition.objects.all()
    if actor.role == "manager":
        return editions
    pinned = visible(actor).values("dictionary_version_id")
    return editions.filter(Q(state=State.PUBLISHED) | Q(state=State.RETIRED, pk__in=pinned))


def lock_catalog():
    # Serializes allocation (including an empty catalog) and changes of current edition.
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(32001)")


def create_draft(actor):
    """Carry terms forward under fresh IDs. Remap every alias in the same INSERT."""
    lock_catalog()
    if Edition.objects.filter(state=State.DRAFT).exists():
        raise Denied("invalid_transition", 409)
    last = Edition.objects.aggregate(last=Max("revision"))["last"] or 0
    draft = Edition.objects.create(author=actor, revision=last + 1)
    source = Edition.objects.filter(state=State.PUBLISHED).first()
    if source:
        # Materialize once so an alias and its target share the same new UUID.
        with connection.cursor() as cursor:
            cursor.execute("""
                WITH copies AS MATERIALIZED (
                    SELECT gen_random_uuid() AS new_id, id, category, normalized_key,
                           label, definition, alias_of_id
                    FROM k_dictionary_entry WHERE dictionary_version_id = %s
                )
                INSERT INTO k_dictionary_entry
                    (id, dictionary_version_id, category, normalized_key, label, definition, alias_of_id)
                SELECT e.new_id, %s, e.category, e.normalized_key, e.label, e.definition, target.new_id
                FROM copies e LEFT JOIN copies target ON target.id = e.alias_of_id
            """, [source.pk, draft.pk])
    return draft


def locked_draft(pk):
    draft = Edition.objects.select_for_update().filter(pk=pk).first()
    if not draft:
        raise Denied("not_found", 404)
    if draft.state != State.DRAFT:
        raise Denied("invalid_transition", 409)
    return draft


def validate_graph(edges):
    """Visit each alias at most once, even for long chains shared by many terms."""
    finished = set()
    for start in edges:
        seen = set()
        node = start
        while node is not None and node not in finished:
            if node in seen or node not in edges:
                raise Denied("invalid", 422, field="alias_of_id")
            seen.add(node)
            node = edges[node]
        finished.update(seen)


def save_entry(pk, data, version, *, editing):
    """Always lock the parent before the term, exactly as the publisher does."""
    if editing:
        parent = Entry.objects.filter(pk=pk).values_list("dictionary_version_id", flat=True).first()
        if not parent:
            raise Denied("not_found", 404)
        draft = locked_draft(parent)
        item = Entry.objects.select_for_update().get(pk=pk, dictionary_version=draft)
        require_version(item, version)
        item.version += 1
    else:
        draft = locked_draft(pk)
        require_version(draft, version)
        item = Entry(dictionary_version=draft)

    category = data["category"]
    key = data["normalized_key"].lower()
    alias = data.get("alias_of_id")
    group = Entry.objects.filter(dictionary_version=draft, category=category)
    if len(key) > 180 or group.exclude(pk=item.pk if editing else None).filter(normalized_key=key).exists():
        raise Denied("invalid", 422, field="normalized_key")
    if editing and item.category != category and Entry.objects.filter(alias_of=item).exists():
        raise Denied("invalid", 422, field="category")
    if alias:
        edges = dict(group.values_list("id", "alias_of_id"))
        if alias not in edges:
            raise Denied("invalid", 422, field="alias_of_id")
        if editing:
            edges[item.pk] = alias
            validate_graph(edges)
    item.category = category
    item.normalized_key = key
    item.label = data["label"]
    item.definition = data["definition"]
    item.alias_of_id = alias
    item.save()
    # Publication must detect edits even when only a term's version was supplied.
    draft.version += 1
    draft.save(update_fields=["version"])
    return item


def publish(pk, version):
    """Validate the whole graph before retiring anything. Both transitions commit together."""
    lock_catalog()
    draft = locked_draft(pk)
    require_version(draft, version)
    edges = dict(Entry.objects.filter(dictionary_version=draft).values_list("id", "alias_of_id"))
    if not edges:
        raise Denied("invalid_transition", 409)
    validate_graph(edges)
    current = Edition.objects.select_for_update().filter(state=State.PUBLISHED).first()
    if current:
        current.state = State.RETIRED
        current.version += 1
        current.save(update_fields=["state", "version"])
    draft.state = State.PUBLISHED
    draft.published_at = timezone.now()
    draft.version += 1
    draft.save(update_fields=["state", "published_at", "version"])
    return draft
