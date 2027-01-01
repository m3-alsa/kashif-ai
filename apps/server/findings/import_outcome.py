"""Reconcile native observations with the rows written by the existing projections."""
from django.db.models import Count

from access.services import Denied
from .models import AssetSource, FieldSource
from .projection_v1 import service_key
from .rules import identity


def summarize(reading, observations, rejected):
    """Count within this reading, never across customers, reports or observation windows."""
    keys = set()
    context = repeated = 0
    for observation in observations:
        fields = observation.normalized
        path = observation.locator["path"]
        if observation.kind == "result":
            key = identity(reading.engagement_id, fields)[0]
        elif observation.kind == "service":
            service = service_key(fields)
            if service is None:
                context += 1
                continue
            key = (path.partition("/ports/port[")[0], service)
        else:
            key = path
        if key in keys:
            repeated += 1
        keys.add(key)
    return dict(unique=len(keys), repeated=repeated, context=context, rejected=rejected)


def reconcile(reading):
    """Fail inside the application savepoint before changing the current reading pointer."""
    if reading.source not in ("nmap", "nuclei"):
        return
    expected = reading.counts.get("outcome")
    if not expected:  # Pre-upgrade readings remain immutable.
        expected = summarize(reading, reading.observation_set.all().iterator(), reading.readingissue_set.count())
    scope = dict(engagement_id=reading.engagement_id, observation__reading_id=reading.pk)
    sources = AssetSource.objects.filter(**scope)
    linked = sources.values("observation_id").distinct().count()
    if reading.source == "nuclei":
        actual = FieldSource.objects.filter(**scope).aggregate(
            unique=Count("occurrence_id", distinct=True), rows=Count("observation_id", distinct=True))
    else:
        hosts = sources.filter(observation__kind="host").values("asset_id").distinct().count()
        ports = sources.filter(service_id__isnull=False).aggregate(
            unique=Count("service_id", distinct=True), rows=Count("observation_id", distinct=True))
        actual = dict(unique=hosts + ports["unique"], rows=hosts + ports["rows"])
    if (linked != reading.counts["observations"] or actual["unique"] != expected["unique"]
            or actual["rows"] != expected["unique"] + expected["repeated"]
            or linked != actual["rows"] + expected["context"]):
        raise Denied("invalid_transition", 409, field="reading", issue="projection_mismatch")
