from django.contrib.postgres.functions import RandomUUID
from django.db import migrations, models
from django.db.models.functions import Now


class Migration(migrations.Migration):
    dependencies = [("reviews","0008_report_review")]
    operations = [
        migrations.CreateModel(name="ReportPdf",fields=[
            ("id",models.UUIDField(primary_key=True,editable=False,serialize=False,db_default=RandomUUID())),
            ("created_at",models.DateTimeField(editable=False,db_default=Now())),
            ("edition",models.OneToOneField("reviews.reportversion",on_delete=models.PROTECT)),
            ("sha256",models.CharField(max_length=64)),
            ("content",models.BinaryField(null=True)),
        ],options={"db_table":"k_report_pdf","constraints":[
            models.UniqueConstraint(fields=("edition","sha256"),name="k_report_pdf_digest")]}),
        migrations.AddField(model_name="delivery",name="pdf_sha256",field=models.CharField(max_length=64,null=True)),
        migrations.RunSQL("""
            ALTER TABLE k_report_pdf ADD CONSTRAINT k_report_pdf_content CHECK (
                content IS NULL OR (octet_length(content) BETWEEN 5 AND 16777216
                AND substring(content FROM 1 FOR 5)=convert_to('%PDF-', 'UTF8')
                AND sha256=encode(sha256(content),'hex')));
            ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_pdf FOREIGN KEY (report_version_id,pdf_sha256)
                REFERENCES k_report_pdf (edition_id,sha256);
            CREATE FUNCTION k_pdf_guard() RETURNS trigger LANGUAGE plpgsql
            SET search_path = pg_catalog, public AS $$
            BEGIN
                IF TG_OP='INSERT' THEN
                    IF NEW.content IS NOT NULL AND EXISTS (SELECT 1 FROM k_report_version
                            WHERE id=NEW.edition_id AND replaced_at IS NULL FOR SHARE) THEN RETURN NEW; END IF;
                ELSIF TG_OP='UPDATE' THEN
                    IF OLD.content IS NOT NULL AND NEW.content IS NULL
                        AND (NEW.id,NEW.edition_id,NEW.created_at,NEW.sha256)=(OLD.id,OLD.edition_id,OLD.created_at,OLD.sha256)
                        AND EXISTS (SELECT 1 FROM k_report_version WHERE id=OLD.edition_id AND replaced_at IS NOT NULL)
                    THEN RETURN NEW; END IF;
                END IF;
                RAISE EXCEPTION 'An issued PDF is immutable' USING ERRCODE='23514';
            END $$;
            CREATE TRIGGER k_pdf_write BEFORE INSERT OR UPDATE OR DELETE ON k_report_pdf
                FOR EACH ROW EXECUTE FUNCTION k_pdf_guard();
            CREATE FUNCTION k_retire_pdf() RETURNS trigger LANGUAGE plpgsql
            SET search_path = pg_catalog, public AS $$
            BEGIN
                UPDATE k_report_pdf SET content=NULL WHERE edition_id=NEW.id;
                RETURN NEW;
            END $$;
            CREATE TRIGGER k_pdf_after_replacement AFTER UPDATE OF replaced_at ON k_report_version
                FOR EACH ROW WHEN (NEW.replaced_at IS NOT NULL) EXECUTE FUNCTION k_retire_pdf();
        ""","""
            DROP TRIGGER k_pdf_after_replacement ON k_report_version;
            DROP FUNCTION k_retire_pdf();
            DROP TRIGGER k_pdf_write ON k_report_pdf;
            DROP FUNCTION k_pdf_guard();
            ALTER TABLE k_delivery DROP CONSTRAINT k_delivery_pdf;
            ALTER TABLE k_report_pdf DROP CONSTRAINT k_report_pdf_content;
        """),
    ]
