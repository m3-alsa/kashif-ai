"""Project only explicitly approved generic findings. Keep legacy backfills unchanged."""
from hashlib import sha256
import json
from uuid import UUID, uuid5

NAMESPACE = UUID("7dc0b8b5-35a4-4d77-a8ff-4176481e3924")
RULE = "mapped-result-v1"


def identity(case, fields):
    location = sha256(json.dumps([fields["address"],fields.get("port")]).encode()).hexdigest()
    definition = fields["identifier"]
    key = uuid5(NAMESPACE,json.dumps([str(case),fields["tool"].casefold(),definition,location]))
    return key, definition if len(definition)<=160 else sha256(definition.encode()).hexdigest(), location


def project(reading, client_id):
    """Within apply's transaction, build immutable citations without asserting open services."""
    from evidence.models import Observation
    from .models import Asset, AssetSource, Finding, Occurrence, FieldSource
    assets, findings, occurrences = {}, {}, {}
    citations, fields = [], []
    scope = dict(client_id=client_id, engagement_id=reading.engagement_id)
    for row in Observation.objects.filter(reading=reading,kind="result").order_by("ordinal").iterator(chunk_size=500):
        data = row.normalized
        key, definition, location = identity(reading.engagement_id,data)
        asset_id = uuid5(NAMESPACE,json.dumps([str(reading.engagement_id),data["tool"].casefold(),data["address"]]))
        appearance = uuid5(key,str(reading.batch_id))
        if asset_id not in assets:
            assets[asset_id] = Asset(id=asset_id,client_id=client_id,identity_key="mapped/"+str(asset_id),
                kind="endpoint",display_name=data["address"],first_seen=row.observed_at,last_seen=row.observed_at)
        if key not in findings:
            findings[key] = Finding(id=key,client_id=client_id,asset_id=asset_id,definition_key=definition,
                location_key=location,title=data["name"],severity=data["severity"])
            occurrences[key] = Occurrence(id=appearance,**scope,finding_id=key,batch_id=reading.batch_id,
                observed_at=row.observed_at,rule_release=RULE,basis={"fields":[
                    k for k in ("tool","identifier","address","port") if k in data]})
        for field,path in row.locator["fields"].items():
            if field=="address":
                citations.append(AssetSource(id=uuid5(row.id,field),**scope,asset_id=asset_id,
                    observation_id=row.id,field=field,value=data[field],locator={"path":path}))
            fields.append(FieldSource(id=uuid5(row.id,field),engagement_id=reading.engagement_id,
                batch_id=row.batch_id,occurrence_id=appearance,observation_id=row.id,field=field,
                locator={"path":path},transformation="direct" if row.raw_value[field]==data[field] else "normalized",
                rule_release=RULE))
    for model,rows in ((Asset,assets.values()),(AssetSource,citations),(Finding,findings.values()),
                       (Occurrence,occurrences.values()),(FieldSource,fields)):
        model.objects.bulk_create(list(rows),batch_size=500,ignore_conflicts=True)
