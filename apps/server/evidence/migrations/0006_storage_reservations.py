# Generated for transactional evidence and archive capacity reservations.
import django.contrib.postgres.functions
import django.db.models.deletion
import django.db.models.functions.datetime
from django.conf import settings
from django.db import migrations, models


FORWARD = """
CREATE TABLE k_storage_reservation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    actor_id uuid,
    engagement_id uuid,
    kind varchar(32) NOT NULL,
    storage_key uuid NOT NULL,
    size_bytes bigint NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'reserved',
    CONSTRAINT k_storage_reservation_uq1 UNIQUE (kind, storage_key),
    CONSTRAINT k_storage_reservation_ck1 CHECK (version > 0),
    CONSTRAINT k_storage_reservation_ck2 CHECK (kind IN ('original','working','report','archive')),
    CONSTRAINT k_storage_reservation_ck3 CHECK (size_bytes >= 0),
    CONSTRAINT k_storage_reservation_ck4 CHECK (state IN ('reserved','stored','released')),
    CONSTRAINT k_storage_reservation_ck5 CHECK (
        (kind = 'archive' AND actor_id IS NULL AND engagement_id IS NULL) OR
        (kind <> 'archive' AND actor_id IS NOT NULL AND engagement_id IS NOT NULL)
    ),
    CONSTRAINT k_storage_reservation_fk1 FOREIGN KEY (actor_id) REFERENCES k_account (id) ON DELETE NO ACTION,
    CONSTRAINT k_storage_reservation_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION
);
CREATE INDEX k_storage_reservation_ix1 ON k_storage_reservation (actor_id, state);
CREATE INDEX k_storage_reservation_ix2 ON k_storage_reservation (engagement_id, state);
CREATE INDEX k_storage_reservation_ix3 ON k_storage_reservation (state);
CREATE TRIGGER k_version_step BEFORE UPDATE ON k_storage_reservation FOR EACH ROW EXECUTE FUNCTION k_guard_version();

INSERT INTO k_storage_reservation
    (created_at, actor_id, engagement_id, kind, storage_key, size_bytes, state)
SELECT created_at, submitted_by_id, engagement_id, 'original', storage_key,
       GREATEST(size_bytes, 16384), 'stored'
FROM k_receipt;

INSERT INTO k_storage_reservation
    (created_at, actor_id, engagement_id, kind, storage_key, size_bytes, state)
SELECT copy.created_at, COALESCE(request.actor_id, receipt.submitted_by_id), copy.engagement_id,
       'working', copy.storage_key, GREATEST(receipt.size_bytes, 16384),
       CASE WHEN copy.state = 'preparing' THEN 'reserved'
            WHEN copy.state IN ('ready','quarantined') THEN 'stored'
            ELSE 'released' END
FROM k_working_copy copy
JOIN k_receipt receipt ON receipt.id = copy.receipt_id
JOIN k_job job ON job.id = copy.job_id
LEFT JOIN k_request_record request ON request.id = job.request_id;
"""

REVERSE = "DROP TABLE k_storage_reservation;"


class Migration(migrations.Migration):
    dependencies = [
        ("evidence", "0005_reader_proposal"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [migrations.RunSQL(FORWARD, REVERSE, state_operations=[
        migrations.CreateModel(
            name="StorageReservation",
            fields=[
                ("id", models.UUIDField(db_default=django.contrib.postgres.functions.RandomUUID(), editable=False,
                                        primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(db_default=django.db.models.functions.datetime.Now(), editable=False)),
                ("version", models.BigIntegerField(db_default=1)),
                ("kind", models.CharField(max_length=32)),
                ("storage_key", models.UUIDField()),
                ("size_bytes", models.BigIntegerField()),
                ("state", models.CharField(db_default="reserved", max_length=32)),
                ("actor", models.ForeignKey(db_constraint=False, db_index=False, null=True,
                                            on_delete=django.db.models.deletion.PROTECT, to=settings.AUTH_USER_MODEL)),
                ("engagement", models.ForeignKey(db_constraint=False, db_index=False, null=True,
                                                 on_delete=django.db.models.deletion.PROTECT, to="access.engagement")),
            ],
            options={
                "db_table": "k_storage_reservation",
                "indexes": [
                    models.Index(fields=["actor", "state"], name="k_storage_reservation_ix1"),
                    models.Index(fields=["engagement", "state"], name="k_storage_reservation_ix2"),
                    models.Index(fields=["state"], name="k_storage_reservation_ix3"),
                ],
                "constraints": [
                    models.UniqueConstraint(fields=("kind", "storage_key"), name="k_storage_reservation_uq1"),
                    models.CheckConstraint(condition=models.Q(kind__in=["original", "working", "report", "archive"]),
                                           name="k_storage_reservation_ck2"),
                    models.CheckConstraint(condition=models.Q(size_bytes__gte=0), name="k_storage_reservation_ck3"),
                    models.CheckConstraint(condition=models.Q(state__in=["reserved", "stored", "released"]),
                                           name="k_storage_reservation_ck4"),
                    models.CheckConstraint(
                        condition=(models.Q(kind="archive", actor__isnull=True, engagement__isnull=True) |
                                   (~models.Q(kind="archive") &
                                    models.Q(actor__isnull=False, engagement__isnull=False))),
                        name="k_storage_reservation_ck5",
                    ),
                ],
            },
        ),
    ])]
