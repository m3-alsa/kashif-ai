"""Reader identity, administrative availability and immutable publication history."""
from django.db import models

from workflow.models import Versioned, reference


class ReaderProfile(Versioned):
    """The source identifies the saved file family. Availability never implies health."""

    code = models.CharField(max_length=64)
    name = models.CharField(max_length=160)
    source = models.CharField(max_length=80)
    active = models.BooleanField(db_default=True)
    manager = reference("access.Account")

    class Meta:
        db_table = "k_reader_profile"


class ProfileVersion(Versioned):
    """Rows reference this ID permanently, including after retirement or trust withdrawal."""

    profile = reference(ReaderProfile)
    revision = models.IntegerField()
    format = models.CharField(max_length=48)
    contract_version = models.IntegerField()
    reader_release = models.CharField(max_length=80)
    package_digest = models.CharField(max_length=64)
    schema_spec = models.JSONField()
    defaults = models.JSONField()
    allowed_changes = models.JSONField()
    state = models.CharField(max_length=32, db_default="draft")
    published_at = models.DateTimeField(null=True)
    reason = models.TextField(null=True)
    author = reference("access.Account")

    class Meta:
        db_table = "k_profile_version"
