"""Exercise historical backfill and relation scoping inside the disposable database."""
from types import SimpleNamespace
from uuid import uuid4

from dictionary_probe import check, connection
from django.apps import apps
from django.db import IntegrityError, transaction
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
    from access.models import Client
    from findings.models import Asset, Finding, MatchDecision
    # The composite client FKs must hold even if application validation is bypassed.
    logged = MatchDecision.objects.first()
    check(logged is not None, "missing reviewed pair")
    foreign = Client.objects.create(reference="E07-foreign", name="Independent client")
    endpoint = Asset.objects.create(client=foreign, identity_key="isolated", kind="endpoint", display_name="example.test")
    other = Finding.objects.create(client=foreign, asset=endpoint, definition_key="different",
                                   location_key="other", title="Independent")
    try:
        with transaction.atomic():
            MatchDecision.objects.create(client_id=logged.client_id, left_finding_id=logged.left_finding_id,
                right_finding=other, action="merge", actor_context_id=logged.actor_context_id, reason="test",
                rule_release="test", before_values={}, after_values={})
    except IntegrityError as error:
        check(error.__cause__.diag.constraint_name=="k_match_decision_fk7", "wrong cross-client guard")
    else:
        raise AssertionError("cross-client match permitted")
    print("D08.1: independent client rejected by composite constraint OK", flush=True)
    result_counts = (FieldSource.objects.count(), Occurrence.objects.count())
    rebuild_results(apps, None)
    check(min(result_counts) > 0 and result_counts == (FieldSource.objects.count(), Occurrence.objects.count()),
          "historical replay duplicated occurrences or field citations")
    before = AssetSource.objects.count()
    backfill(apps, None)
    check(before > 0 and AssetSource.objects.count()==before, "historical replay duplicated facts")
    records = AssetSource.objects.filter(field="address",value="192.0.2.1",service_id=None)
    # One asset may have several citations. UUID ordering cannot guarantee two endpoints.
    records = records.filter(observation__reading__context__current_reading_id=F("observation__reading_id"))
    first = records.order_by("id").first()
    check(first is not None, "missing current address citation")
    second = records.filter(engagement_id=first.engagement_id, client_id=first.client_id).exclude(
        asset_id=first.asset_id).order_by("id").first()
    check(second is not None, "expected distinct assets for the same reported address")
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
    # Other journeys also retain superseded citations. The FK requires the
    # retired observation to belong to the same engagement as this edge.
    retired = AssetSource.objects.filter(field="matched-at", **scope).exclude(
        observation__reading__context__current_reading_id=F("observation__reading_id")).first()
    check(retired is not None,"no historical test citation")
    reverse = AssetRelation.objects.create(client_id=first.client_id, from_asset=second.asset,
        to_asset=first.asset, kind="expired", state="observed")
    RelationSource.objects.create(**scope, relation=reverse, observation=retired.observation, locator=retired.locator)
    check(len(visible())==1, "superseded relation visible")
    from evidence.models import Receipt
    from reviews.freeze import capture_context
    from reviews.report_limits import ReportBudget
    declined = AssetRelation.objects.create(client_id=first.client_id,from_asset=first.asset,
        to_asset=second.asset,kind="excluded-context",state="rejected")
    RelationSource.objects.create(**scope,relation=declined,observation=first.observation,locator=first.locator)
    context = capture_context(first.engagement,Receipt.objects.none(),ReportBudget())
    check([edge[1] for edge in context["links"]]==["test-only"],"rejected relationship leaked into report")
    transaction.set_rollback(True)
    print("D07.1: projection replay, cited links and retired source isolation OK",flush=True)


if __name__=="__main__":
    main()
