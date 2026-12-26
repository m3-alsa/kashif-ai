"""Initial account model from DB01. No automatic administrator bootstrap."""
from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.postgres.functions import RandomUUID
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower, Now, Trim
from django.db.models.lookups import GreaterThan

from workflow.models import Record, Versioned, reference
from .engagements import Assignment, Authorization, Client, Engagement, ScopeVersion


class ViewPreference(Versioned):
    """Presentation only. Window identifiers are reauthorized on every retrieval."""

    account = reference("access.Account")
    view_key = models.CharField(max_length=80)
    layout = models.JSONField()

    class Meta:
        db_table = "k_view_preference"


class DecisionContext(Record):
    """Immutable authority at the instant an assignment-scoped decision is accepted."""

    client = reference(Client)
    engagement = reference(Engagement, null=True)
    authorization = reference(Authorization)
    scope_version = reference(ScopeVersion, null=True)
    assignment = reference(Assignment, null=True)
    followup_assignment_id = models.UUIDField(null=True)
    actor = reference("access.Account")
    actor_role = models.CharField(max_length=32)
    decided_at = models.DateTimeField()
    action = models.CharField(max_length=80)

    class Meta:
        db_table = "k_decision_context"


class AccountManager(BaseUserManager):
    """Create only explicit product identities; never persist raw passwords."""

    def create_user(self, login, display_name, role, password=None, *, phone="", email="", digital_address=""):
        account = self.model(login=login.strip().lower(), display_name=display_name.strip(), role=role,
                             phone=phone, email=email, digital_address=digital_address)
        account.set_password(password)
        account.full_clean(validate_unique=False, validate_constraints=False)
        account.save(using=self._db, force_insert=True)
        return account


class Account(AbstractBaseUser):
    """One normalized login and one product role per identity."""

    class Role(models.TextChoices):
        MANAGER = "manager"
        ANALYST = "analyst"
        REVIEWER = "reviewer"

    id = models.UUIDField(primary_key=True, db_default=RandomUUID(), editable=False)
    created_at = models.DateTimeField(db_default=Now(), editable=False)
    version = models.BigIntegerField(db_default=1)
    login = models.CharField(max_length=150, unique=True)
    display_name = models.CharField(max_length=180)
    # Optional professional contacts. Neither credentials nor password reset destinations.
    phone = models.CharField(max_length=32, blank=True, default="", db_default="")
    email = models.EmailField(blank=True, default="", db_default="")
    digital_address = models.CharField(max_length=180, blank=True, default="", db_default="")
    role = models.CharField(max_length=32, choices=Role)
    is_active = models.BooleanField(default=True, db_default=True)
    must_change_password = models.BooleanField(default=True, db_default=True)
    session_epoch = models.BigIntegerField(db_default=0)

    objects = AccountManager()
    USERNAME_FIELD = "login"
    REQUIRED_FIELDS = ["display_name", "role"]

    class Meta:
        db_table = "k_account"
        constraints = [
            models.CheckConstraint(condition=Q(version__gt=0), name="k_account_ck1"),
            models.CheckConstraint(condition=GreaterThan(Trim("login"), models.Value("")), name="k_account_ck2"),
            models.CheckConstraint(condition=GreaterThan(Trim("display_name"), models.Value("")), name="k_account_ck3"),
            models.CheckConstraint(condition=GreaterThan(Trim("password"), models.Value("")), name="k_account_ck4"),
            models.CheckConstraint(condition=Q(role__in=["manager", "analyst", "reviewer"]), name="k_account_ck5"),
            models.CheckConstraint(condition=Q(session_epoch__gte=0), name="k_account_ck6"),
            models.CheckConstraint(condition=Q(login=Lower(Trim(F("login")))), name="k_account_ck7"),
        ]


class ActiveSession(Record):
    """One current period per account. Store only a digest of Django's opaque key."""

    account = models.OneToOneField(Account, on_delete=models.PROTECT, db_constraint=False)
    key_digest = models.CharField(max_length=64, unique=True)
    epoch = models.BigIntegerField()
    expires_at = models.DateTimeField()

    class Meta:
        db_table = "k_active_session"
        constraints = [
            models.CheckConstraint(condition=Q(key_digest__regex=r"^[0-9a-f]{64}$"), name="k_active_session_ck1"),
            models.CheckConstraint(condition=Q(epoch__gt=0), name="k_active_session_ck2"),
            models.CheckConstraint(condition=Q(expires_at__gt=F("created_at")), name="k_active_session_ck3"),
        ]
        indexes = [models.Index(fields=["expires_at"], name="k_active_session_ix1")]


class RequestRecord(Versioned):
    """Idempotency is scoped to the actor, authorization period and operation."""

    actor = reference(Account)
    context_id = models.UUIDField(null=True)
    period_key = models.UUIDField()
    action = models.CharField(max_length=80)
    request_key = models.UUIDField()
    body_digest = models.CharField(max_length=64)
    state = models.CharField(max_length=32, db_default="pending")
    result_ref = models.UUIDField(null=True)
    finished_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_request_record"
        constraints = [
            models.UniqueConstraint(fields=["actor", "period_key", "action", "request_key"], name="k_request_record_uq1"),
            models.UniqueConstraint(fields=["id", "actor"], name="k_request_record_uq2"),
            models.CheckConstraint(condition=Q(version__gt=0), name="k_request_record_ck1"),
            models.CheckConstraint(condition=GreaterThan(Trim("action"), models.Value("")), name="k_request_record_ck2"),
            models.CheckConstraint(condition=Q(body_digest__regex=r"^[0-9a-f]{64}$"), name="k_request_record_ck3"),
            models.CheckConstraint(condition=Q(state__in=["pending","committed","rejected"]), name="k_request_record_ck4"),
            models.CheckConstraint(condition=Q(state="pending",finished_at__isnull=True) |
                                   (~Q(state="pending") & Q(finished_at__isnull=False)), name="k_request_record_ck5"),
            models.CheckConstraint(condition=~Q(state="committed") | Q(result_ref__isnull=False), name="k_request_record_ck6"),
        ]
        indexes = [
            models.Index(fields=["created_at"], condition=Q(state="pending"), name="k_request_record_ix1"),
            models.Index(fields=["context_id"], name="k_request_record_ix2"),
        ]
