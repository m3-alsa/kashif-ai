"""DB01 user layouts. Database constraints protect the identity and version boundary."""
from django.contrib.postgres.functions import RandomUUID
from django.db import migrations, models
from django.db.models.functions import Now

SCHEMA = """
CREATE TABLE k_view_preference (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    account_id uuid NOT NULL,
    view_key varchar(80) NOT NULL,
    layout jsonb NOT NULL,
    CONSTRAINT k_view_preference_uq1 UNIQUE (account_id, view_key),
    CONSTRAINT k_view_preference_ck1 CHECK (version > 0),
    CONSTRAINT k_view_preference_ck2 CHECK (btrim(view_key) <> ''),
    CONSTRAINT k_view_preference_ck3 CHECK (jsonb_typeof(layout) = 'object'),
    CONSTRAINT k_view_preference_fk1 FOREIGN KEY (account_id) REFERENCES k_account (id) ON DELETE NO ACTION
);
CREATE TRIGGER k_version_step BEFORE UPDATE ON k_view_preference FOR EACH ROW EXECUTE FUNCTION k_guard_version();
"""


class Migration(migrations.Migration):
    dependencies = [("access", "0004_interventions")]
    operations = [migrations.RunSQL(SCHEMA, "DROP TABLE k_view_preference", state_operations=[
        migrations.CreateModel(name="ViewPreference", fields=[
            ("id", models.UUIDField(db_default=RandomUUID(), editable=False, primary_key=True, serialize=False)),
            ("created_at", models.DateTimeField(db_default=Now(), editable=False)),
            ("version", models.BigIntegerField(db_default=1)),
            ("account", models.ForeignKey(db_constraint=False, db_index=False, on_delete=models.PROTECT, to="access.account")),
            ("view_key", models.CharField(max_length=80)),
            ("layout", models.JSONField()),
        ], options={"db_table": "k_view_preference"}),
    ])]
