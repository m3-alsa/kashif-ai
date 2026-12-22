"""Versioned glossary shared across engagements. DB01 adds composite FKs and sealing triggers."""
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower, Trim
from django.db.models.lookups import GreaterThan

from workflow.models import Versioned, reference


class DictionaryVersion(Versioned):
    """Revision is the stable edition number. Version changes on each draft mutation."""

    class State(models.TextChoices):
        DRAFT = "draft"
        PUBLISHED = "published"
        RETIRED = "retired"

    revision = models.IntegerField()
    state = models.CharField(max_length=32, choices=State, db_default="draft")
    author = reference("access.Account")
    published_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "k_dictionary_version"
        constraints = [
            models.UniqueConstraint(fields=["revision"], name="k_dictionary_version_uq1"),
            models.UniqueConstraint(fields=["state"], condition=Q(state__in=["draft", "published"]),
                                    name="k_dictionary_version_ux1"),
            models.CheckConstraint(condition=Q(version__gt=0), name="k_dictionary_version_ck1"),
            models.CheckConstraint(condition=Q(state__in=["draft", "published", "retired"]),
                                   name="k_dictionary_version_ck2"),
            models.CheckConstraint(condition=Q(revision__gt=0), name="k_dictionary_version_ck3"),
            models.CheckConstraint(condition=Q(state="draft", published_at__isnull=True) |
                                   (~Q(state="draft") & Q(published_at__isnull=False)),
                                   name="k_dictionary_version_ck4"),
        ]
        indexes = [models.Index(fields=["author"], name="k_dictionary_version_ix2")]


class DictionaryEntry(Versioned):
    """A term or alias. Aliases never reference another category or edition."""

    dictionary_version = reference(DictionaryVersion)
    category = models.CharField(max_length=64)
    normalized_key = models.CharField(max_length=180)
    label = models.CharField(max_length=200)
    definition = models.TextField()
    alias_of = reference("self", null=True)

    class Meta:
        db_table = "k_dictionary_entry"
        constraints = [
            models.UniqueConstraint(fields=["dictionary_version", "category", "normalized_key"],
                                    name="k_dictionary_entry_uq1"),
            models.UniqueConstraint(fields=["id", "dictionary_version", "category"],
                                    name="k_dictionary_entry_uq2"),
            models.CheckConstraint(condition=Q(version__gt=0), name="k_dictionary_entry_ck1"),
            *[models.CheckConstraint(condition=GreaterThan(Trim(field), models.Value("")),
                                     name=f"k_dictionary_entry_ck{index}")
              for index, field in enumerate(("category", "normalized_key", "label", "definition"), 2)],
            models.CheckConstraint(condition=~Q(alias_of=F("id")), name="k_dictionary_entry_ck6"),
            models.CheckConstraint(condition=Q(normalized_key=Lower(Trim("normalized_key"))),
                                   name="k_dictionary_entry_ck7"),
        ]
        indexes = [models.Index(fields=["alias_of"], name="k_dictionary_entry_ix1")]
