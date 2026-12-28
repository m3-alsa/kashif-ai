from django.contrib.postgres.functions import RandomUUID
from django.db import migrations, models
from django.db.models.functions import Now


class Migration(migrations.Migration):
    dependencies = [("reviews","0006_corrections")]
    operations = [
        migrations.CreateModel(name="ReportTemplate",fields=[
            ("id",models.UUIDField(primary_key=True,editable=False,serialize=False,db_default=RandomUUID())),
            ("created_at",models.DateTimeField(editable=False,db_default=Now())),
            ("version",models.BigIntegerField(db_default=1)),
            ("family",models.CharField(max_length=160)),
            ("name",models.CharField(max_length=80)),
            ("author",models.ForeignKey("access.account",on_delete=models.PROTECT)),
            ("layout",models.JSONField()),
        ],options={"db_table":"k_report_template","constraints":[
            models.UniqueConstraint(fields=("family","version"),name="k_report_template_uq1")]}),
        migrations.RunSQL("""
            ALTER TABLE k_report_template ADD CONSTRAINT k_report_template_shape CHECK (
                version>0 AND length(trim(name))>0 AND jsonb_typeof(layout)='object' AND
                layout ?& ARRAY['style','kinds'] AND layout - 'style' - 'kinds' = '{}'::jsonb);
            CREATE FUNCTION k_freeze_report_template() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION 'Report template revisions are immutable';
            END $$;
            CREATE TRIGGER k_report_template_freeze BEFORE UPDATE OR DELETE ON k_report_template
                FOR EACH ROW EXECUTE FUNCTION k_freeze_report_template();
        ""","""
            DROP TRIGGER k_report_template_freeze ON k_report_template;
            DROP FUNCTION k_freeze_report_template();
            ALTER TABLE k_report_template DROP CONSTRAINT k_report_template_shape;
        """),
    ]
