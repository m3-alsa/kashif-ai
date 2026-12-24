"""Rehearse an expiry missed while the worker is stopped, then redeliver on restart."""
from datetime import timedelta
import sys
from time import sleep

from access_probe import check,connection
from django.utils.timezone import now
from access.models import Account,Authorization,DecisionContext
from evidence.models import Receipt
from findings.models import Occurrence
from operations.models import Notification
from remediation.expiry import process_expiries
from remediation.models import FollowupCycle,RiskAcceptance


def seed():
    at = now()
    appearance = Occurrence.objects.order_by("created_at").first()
    case = appearance.engagement
    manager = Account.objects.filter(role="manager",is_active=True).first()
    author = Account.objects.filter(role="analyst").first()
    # An explicit synthetic fixture in the disposable test database, outside the HTTP rehearsal.
    grant = Authorization.objects.create(client=case.client,contract_ref="Expiry rehearsal",revision=1,
        purpose="risk",recorded_by=manager,scope=case.scope_version.limits,grantor="Test",starts_at=at-timedelta(days=1),
        ends_at=at+timedelta(days=1))
    context = DecisionContext.objects.create(actor=manager,actor_role="manager",client=case.client,
        engagement=case,scope_version=case.scope_version,authorization=grant,action="decideRisk",decided_at=at)
    cycle = FollowupCycle.objects.create(client=case.client,finding=appearance.finding,number=1,
        scope_key="offline-replay",founding_occurrence=appearance,starts_at=at,manual_reason="Test",
        original_due=grant.ends_at,current_due=grant.ends_at)
    RiskAcceptance.objects.create(cycle=cycle,client=case.client,finding=appearance.finding,
        scope_key=cycle.scope_key,requester=author,approver=manager,authority=context,state="accepted",
        decided_at=at,starts_at=at,ends_at=at+timedelta(seconds=1),reason="Test",decision_reason="Test",
        proof_ref=Receipt.objects.filter(engagement=case).first().pk)
    sleep(1.1)
    check(not Notification.objects.filter(object_ref=cycle.pk).exists(),"worker still active")


def main():
    mode = sys.argv[1]
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(),current_user")
        role = "worker" if mode=="replay" else "runtime"
        check(cursor.fetchone()==("kashif_test","kashif_test_"+role),"unsafe target")
    if mode=="seed":
        seed()
    elif mode=="replay":
        process_expiries()
    else:
        cycle = FollowupCycle.objects.get(scope_key="offline-replay")
        recipients = list(Notification.objects.filter(kind="risk_expired",object_ref=cycle.pk)
                          .values_list("recipient_id",flat=True))
        expected = set(Account.objects.filter(role="manager",is_active=True).values_list("pk",flat=True))
        check(expected and set(recipients)==expected and len(recipients)==len(expected),"expiry replay mismatch")
        print("D11.1: offline expiry, two separate worker starts, one event per manager OK",flush=True)


if __name__=="__main__":
    main()
