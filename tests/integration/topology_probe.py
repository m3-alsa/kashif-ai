"""Exercise historical backfill and relation scoping inside the disposable database."""
from types import SimpleNamespace
from uuid import uuid4

from dictionary_probe import check, connection
from django.apps import apps
from django.db import transaction
from django.db.models import F

from access.models import Account
from findings.inventory import listing
from findings.models import AssetSource, AssetRelation, RelationSource
from findings.projection_v1 import backfill
from findings.models import FieldSource, Occurrence
from findings.results_v1 import backfill as rebuild_results


@transaction.atomic
def main():
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(), current_user")
        check(cursor.fetchone()==("kashif_test","kashif_test_migrator"), "unsafe projection test")
    result_counts = (FieldSource.objects.count(), Occurrence.objects.count())
    rebuild_results(apps, None)
    check(min(result_counts) > 0 and result_counts == (FieldSource.objects.count(), Occurrence.objects.count()),
          "historical replay duplicated occurrences or field citations")
    before = AssetSource.objects.count()
    backfill(apps, None)
    check(before > 0 and AssetSource.objects.count()==before, "historical replay duplicated facts")
    records = AssetSource.objects.filter(field="address",value="192.0.2.1",service_id=None)
    first, second = list(records.order_by("id")[:2])
    scope = dict(client_id=first.client_id, engagement_id=first.engagement_id)
    edge = AssetRelation.objects.create(client_id=first.client_id, from_asset=first.asset,
        to_asset=second.asset, kind="test-only", state="inferred")
    request = SimpleNamespace(actor=SimpleNamespace(role=Account.Role.MANAGER),headers={})
    live = SimpleNamespace(pk=uuid4())

    def visible():
        rows, project, _ = listing(request, live, "relations", first.engagement_id, "")
        return [project(row) for row in rows]

    check(not visible(), "uncited relation was visible")
    RelationSource.objects.create(**scope, relation=edge, observation=first.observation, locator=first.locator)
    check(visible()[0]["sources"]==[first.observation_id], "citation missing")
    retired = AssetSource.objects.filter(field="matched-at").exclude(
        observation__reading__context__current_reading_id=F("observation__reading_id")).first()
    check(retired is not None,"no historical test citation")
    reverse = AssetRelation.objects.create(client_id=first.client_id, from_asset=second.asset,
        to_asset=first.asset, kind="expired", state="observed")
    RelationSource.objects.create(**scope, relation=reverse, observation=retired.observation, locator=retired.locator)
    check(len(visible())==1, "superseded relation visible")
    transaction.set_rollback(True)
    print("D07.1: projection replay, cited links and retired source isolation OK",flush=True)


if __name__=="__main__":
    main()
