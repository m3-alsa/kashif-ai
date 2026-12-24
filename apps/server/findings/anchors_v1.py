"""Pin exact endpoint aliases to one existing asset without rewriting source records."""
from .match_rules import endpoint_key


def align(registry, case_id, reading_id=None):
    Finding = registry.get_model("findings", "Finding")
    Source = registry.get_model("findings", "FieldSource")
    selected = Source.objects.filter(engagement_id=case_id, field="matched-at")
    if reading_id:
        selected = selected.filter(observation__reading_id=reading_id)
    keys = {endpoint_key(value) for value in selected.values_list("observation__normalized__matched-at", flat=True)}
    keys.discard(None)
    if not keys:
        return
    targets = Finding.objects.filter(location_key__in=keys, occurrence__engagement_id=case_id,
                                    service_id=None, asset__kind="endpoint").distinct().order_by("created_at", "id")
    anchors, changed = {}, []
    for row in targets:
        anchor = anchors.setdefault(row.location_key, row.asset_id)
        if row.asset_id != anchor:
            row.asset_id = anchor
            row.version += 1
            changed.append(row)
    Finding.objects.bulk_update(changed, ["asset", "version"], batch_size=250)


def backfill(registry, schema_editor):
    Source = registry.get_model("findings", "FieldSource")
    for case_id in Source.objects.values_list("engagement_id", flat=True).distinct():
        align(registry, case_id)
