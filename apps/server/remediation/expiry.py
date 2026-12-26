"""Durable, catch-up expiry notifications. No timers held in the web process."""
from django.db.models import CharField, Exists, OuterRef, Value
from django.db.models.functions import Cast, Concat
from django.utils.timezone import now

from access.mandates import bump
from access.models import Account
from operations.models import Notification
from .models import RiskAcceptance


def revoke(row,at,reason):
    """Persist withdrawal and its review notice in the caller's transaction."""
    bump(row,state="revoked",revoked_at=at,revoke_reason=reason)
    Notification.objects.bulk_create([
        Notification(recipient_id=manager,kind="risk_revoked",object_ref=row.cycle_id,
                     event_key=f"risk-revoked:{row.pk}")
        for manager in Account.objects.filter(role="manager",is_active=True).values_list("pk",flat=True)
    ],ignore_conflicts=True)
    return row


def process_expiries():
    """Replay overdue rows in bounded batches. The recipient/event key is unique."""
    at = now()
    for manager in Account.objects.filter(role="manager",is_active=True).values_list("pk",flat=True):
        delivered = Notification.objects.filter(recipient_id=manager,event_key=OuterRef("event"))
        expired = RiskAcceptance.objects.filter(state="accepted",ends_at__lte=at).annotate(
            event=Concat(Value("risk-expired:"),Cast("pk",output_field=CharField()))
        ).filter(~Exists(delivered)).order_by("ends_at","pk")
        Notification.objects.bulk_create([
            Notification(recipient_id=manager,kind="risk_expired",object_ref=cycle,event_key=event)
            for event,cycle in expired.values_list("event","cycle_id")[:100]
        ],ignore_conflicts=True)
