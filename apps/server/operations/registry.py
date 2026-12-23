"""Bind each catalog reader to one component in the catalog transaction."""
from datetime import timedelta

from django.db.models import OuterRef, Subquery
from django.utils import timezone

from .models import Component, HealthMeasurement
from .public import seconds


def register(reader):
    from evidence.contracts import PACKAGES
    package = PACKAGES[reader.source]
    return Component.objects.create(code="reader." + reader.pk.hex, kind="reader",
        active=reader.active, settings={"reader_profile_id": str(reader.pk)},
        release=package["reader_release"], contract_version=package["contract_version"])


def measured():
    latest = HealthMeasurement.objects.filter(component_id=OuterRef("pk")).order_by("-measured_at", "id")
    return Component.objects.annotate(last_time=Subquery(latest.values("measured_at")[:1]),
                                      last_state=Subquery(latest.values("readiness")[:1]))


def stale(row):
    return not row or not row.last_time or row.last_time <= timezone.now() - timedelta(
        seconds=seconds(row.settings, "stale_after_seconds"))
