"""Project approved result records in the same transaction as their asset citations."""
from uuid import uuid5

from .rules import identity, LEVELS

RULE = "exact-template-location-v1"


def project(registry, reading, client_id):
    """Re-reading replaces visible citations, never the observation clock or verdict."""
    Finding = registry.get_model("findings", "Finding")
    Occurrence = registry.get_model("findings", "Occurrence")
    FieldSource = registry.get_model("findings", "FieldSource")
    AssetSource = registry.get_model("findings", "AssetSource")
    sources = AssetSource.objects.filter(observation__reading_id=reading.pk,
        observation__kind="result", field="matched-at").select_related("observation").order_by("observation__ordinal")
    findings, appearances, fields = {}, {}, []
    scope = dict(client_id=client_id, engagement_id=reading.engagement_id)
    for source in sources.iterator(chunk_size=500):
        row = source.observation
        data = row.normalized
        key, definition, location = identity(reading.engagement_id, data)
        occurrence = uuid5(key, str(reading.batch_id))
        level = data.get("info.severity", "").lower()
        if key not in findings:
            findings[key] = Finding(id=key, client_id=client_id, asset_id=source.asset_id,
                definition_key=definition, location_key=location,
                title=data.get("info.name", data["template-id"]),
                severity=level if level in LEVELS else "unknown")
            appearances[key] = Occurrence(id=occurrence, **scope, finding_id=key, batch_id=reading.batch_id,
                observed_at=row.observed_at, rule_release=RULE, basis={"fields":["template-id", "matched-at"]})
        for field, path in row.locator["fields"].items():
            fields.append(FieldSource(id=uuid5(row.id, field), engagement_id=row.engagement_id,
                batch_id=row.batch_id, occurrence_id=occurrence, observation_id=row.pk, field=field,
                locator={"path":path}, transformation="direct", rule_release=RULE))
    for model, rows in ((Finding, findings.values()), (Occurrence, appearances.values()), (FieldSource, fields)):
        model.objects.bulk_create(list(rows), batch_size=500, ignore_conflicts=True)


def backfill(registry, schema_editor):
    Reading = registry.get_model("evidence", "Reading")
    rows = Reading.objects.filter(selections__isnull=False).distinct().select_related("engagement")
    for reading in rows.order_by("created_at", "pk").iterator(chunk_size=50):
        project(registry, reading, reading.engagement.client_id)
