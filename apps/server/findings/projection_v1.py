"""Frozen D07.1 projection shared by historical backfill and application decisions.

Keep this version independent of live models. All writes run inside the caller's
transaction, including a change to the selected interpretation of a receipt.
"""
from urllib.parse import urlsplit
from uuid import UUID, uuid5

NAMESPACE = UUID("28236796-406d-462c-9c33-c1ee66dd7538")


def endpoint_label(value):
    """Extract a reported host without retaining URL parameters or credentials."""
    try:
        host = urlsplit(value if "://" in value else "//"+value).hostname
    except ValueError:
        return None
    return host if host and not any(c.isspace() for c in host) else None


def service_key(fields):
    transport = fields.get("protocol", "").lower()
    port = fields.get("port", "")
    if (fields.get("state") != "open" or not transport or len(transport) > 24
            or not port.isascii() or not port.isdigit() or not 1 <= int(port) <= 65535):
        return None
    return transport, int(port), fields["address"]


def materialize(registry, reading, client_id):
    """Bind service rows to their exact XML host, never to an address lookup.

    Receipt and structural path stay stable across re-interpretations. An address
    repeated elsewhere remains a distinct candidate until identity review.
    """
    Asset = registry.get_model("findings", "Asset")
    Service = registry.get_model("findings", "Service")
    Source = registry.get_model("findings", "AssetSource")
    Observation = registry.get_model("evidence", "Observation")
    observations = Observation.objects.filter(reading_id=reading.pk).order_by("ordinal")
    assets, services, citations = {}, {}, []
    for row in observations.iterator(chunk_size=500):
        path, fields = row.locator["path"], row.normalized
        anchor = path.partition("/ports/port[")[0] if row.kind == "service" else path
        key = f"{reading.receipt_id}/{anchor}"
        asset_id = uuid5(NAMESPACE, key)
        service_id = None
        if row.kind in ("host", "result"):
            label = fields.get("address") if row.kind == "host" else endpoint_label(fields.get("matched-at", ""))
            if not label:
                continue
            assets[asset_id] = Asset(id=asset_id, client_id=client_id, identity_key=key,
                kind="host" if row.kind == "host" else "endpoint", display_name=label,
                first_seen=row.observed_at, last_seen=row.observed_at)
        elif row.kind == "service":
            parent = assets.get(asset_id)
            if not parent or parent.display_name != fields.get("address"):
                continue
            identity = service_key(fields)
            if identity:
                transport, port, endpoint = identity
                service_id = uuid5(asset_id, f"{transport}/{port}/{endpoint}")
                services[service_id] = Service(id=service_id, asset_id=asset_id, transport=transport,
                    port=port, endpoint=endpoint)
        else:
            continue
        for field, locator in row.locator["fields"].items():
            if field not in fields or (row.kind == "result" and field != "matched-at"):
                continue
            value = assets[asset_id].display_name if row.kind == "result" else fields[field]
            citations.append(Source(id=uuid5(row.pk, field), client_id=client_id,
                engagement_id=row.engagement_id, asset_id=asset_id, service_id=service_id,
                observation_id=row.pk, field=field, value=value, locator={"path":locator}))

    # Reapplying a prior reading is idempotent. No employee can edit history here.
    for model, rows in ((Asset, assets.values()), (Service, services.values()), (Source, citations)):
        model.objects.bulk_create(list(rows), batch_size=500, ignore_conflicts=True)


def backfill(registry, schema_editor):
    """Upgrade existing installations without changing approval or observation times."""
    Reading = registry.get_model("evidence", "Reading")
    rows = Reading.objects.filter(selections__isnull=False).distinct().select_related("engagement")
    for row in rows.iterator(chunk_size=50):
        materialize(registry, row, row.engagement.client_id)
