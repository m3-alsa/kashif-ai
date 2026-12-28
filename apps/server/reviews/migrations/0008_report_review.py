from django.contrib.postgres.functions import RandomUUID
from django.db import migrations, models
from django.db.models.functions import Now


def identity():
    return [
        ("id",models.UUIDField(primary_key=True,editable=False,serialize=False,db_default=RandomUUID())),
        ("created_at",models.DateTimeField(editable=False,db_default=Now())),
    ]


class Migration(migrations.Migration):
    dependencies = [("reviews","0007_report_template")]
    operations = [
        migrations.CreateModel(name="ReportReview",fields=[
            *identity(),
            ("report",models.ForeignKey("reviews.report",on_delete=models.PROTECT)),
            ("author",models.ForeignKey("access.account",on_delete=models.PROTECT)),
            ("report_version",models.PositiveBigIntegerField()),
            ("action",models.CharField(max_length=16)),
            ("section_id",models.CharField(max_length=64)),
            ("parent",models.OneToOneField("reviews.reportreview",null=True,on_delete=models.PROTECT)),
            ("body",models.CharField(max_length=2000)),
        ],options={"db_table":"k_report_review"}),
        migrations.CreateModel(name="ReportChange",fields=[
            *identity(),
            ("edition",models.OneToOneField("reviews.reportversion",on_delete=models.PROTECT)),
            ("changes",models.JSONField()),
        ],options={"db_table":"k_report_change"}),
        migrations.RunSQL("""
            ALTER TABLE k_report_review ADD CONSTRAINT k_report_review_shape CHECK (
                report_version>0 AND (
                    (action IN ('comment','resolve') AND (action='resolve')=(parent_id IS NOT NULL)
                      AND length(trim(body))>0 AND length(section_id)>0)
                    OR (action IN ('keep_local','load_latest') AND parent_id IS NULL
                      AND body='' AND section_id='')));
            ALTER TABLE k_report_review ADD CONSTRAINT k_report_review_thread UNIQUE(id,report_id,section_id);
            ALTER TABLE k_report_review ADD CONSTRAINT k_report_review_parent
                FOREIGN KEY(parent_id,report_id,section_id) REFERENCES k_report_review(id,report_id,section_id);
            ALTER TABLE k_report_change ADD CONSTRAINT k_report_change_shape CHECK (jsonb_typeof(changes)='array');
            CREATE FUNCTION k_freeze_report_review() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION 'Report review history is immutable';
            END $$;
            CREATE TRIGGER k_report_review_freeze BEFORE UPDATE OR DELETE ON k_report_review
                FOR EACH ROW EXECUTE FUNCTION k_freeze_report_review();
            CREATE TRIGGER k_report_change_freeze BEFORE UPDATE OR DELETE ON k_report_change
                FOR EACH ROW EXECUTE FUNCTION k_freeze_report_review();
        ""","""
            DROP TRIGGER k_report_review_freeze ON k_report_review;
            DROP TRIGGER k_report_change_freeze ON k_report_change;
            DROP FUNCTION k_freeze_report_review();
            ALTER TABLE k_report_review DROP CONSTRAINT k_report_review_parent;
            ALTER TABLE k_report_review DROP CONSTRAINT k_report_review_thread, DROP CONSTRAINT k_report_review_shape;
            ALTER TABLE k_report_change DROP CONSTRAINT k_report_change_shape;
        """),
    ]
