"""Initial account model from DB01. No automatic administrator bootstrap."""
from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.postgres.functions import RandomUUID
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower, Now, Trim
from django.db.models.lookups import GreaterThan


class AccountManager(BaseUserManager):
    """Create only explicit product identities; never persist raw passwords."""

    def create_user(self, login, display_name, role, password=None):
        account = self.model(login=login.strip().lower(), display_name=display_name.strip(), role=role)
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
