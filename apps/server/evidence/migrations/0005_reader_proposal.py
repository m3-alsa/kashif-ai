from django.contrib.postgres.functions import RandomUUID
from django.db import migrations, models
from django.db.models.functions import Now


class Migration(migrations.Migration):
    dependencies = [("evidence","0004_operation_inputs")]
    operations = [
        migrations.CreateModel(name="ReaderProposal",fields=[
            ("id",models.UUIDField(primary_key=True,editable=False,serialize=False,db_default=RandomUUID())),
            ("created_at",models.DateTimeField(editable=False,db_default=Now())),
            ("version",models.BigIntegerField(db_default=1)),
            ("assignment",models.ForeignKey("access.assignment",on_delete=models.PROTECT)),
            ("source",models.CharField(max_length=80)),
            ("settings",models.JSONField()),
            ("state",models.CharField(max_length=16)),
            ("reason",models.TextField(null=True)),
            ("published",models.OneToOneField("evidence.profileversion",null=True,on_delete=models.PROTECT)),
        ],options={"db_table":"k_reader_proposal"}),
        migrations.RunSQL("""
            ALTER TABLE k_reader_proposal ADD CONSTRAINT k_proposal_state CHECK
              (state IN ('draft','submitted','returned','published') AND
               ((state='published') = (published_id IS NOT NULL)) AND
               (state NOT IN ('published','returned') OR nullif(btrim(reason),'') IS NOT NULL));
            CREATE FUNCTION k_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
              IF OLD.state='published' OR NEW.version<>OLD.version+1 OR
                  (OLD.state='submitted' AND (NEW.settings IS DISTINCT FROM OLD.settings OR
                                              NEW.state NOT IN ('returned','published'))) OR
                  (OLD.state IN ('draft','returned') AND NEW.state NOT IN ('draft','submitted')) THEN
                RAISE EXCEPTION 'Invalid reader proposal transition';
              END IF;
              RETURN NEW;
            END $$;
            CREATE TRIGGER k_proposal_update BEFORE UPDATE ON k_reader_proposal
              FOR EACH ROW EXECUTE FUNCTION k_proposal_guard();
        ""","""
            DROP TRIGGER k_proposal_update ON k_reader_proposal;
            DROP FUNCTION k_proposal_guard();
            ALTER TABLE k_reader_proposal DROP CONSTRAINT k_proposal_state;
        """),
    ]
