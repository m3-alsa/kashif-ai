"""Optional manager-maintained contacts for existing and new employees."""
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("access", "0005_workspace")]

    operations = [
        migrations.AddField("account", "phone", models.CharField(max_length=32, blank=True, default="", db_default="")),
        migrations.AddField("account", "email", models.EmailField(blank=True, default="", db_default="")),
        migrations.AddField("account", "digital_address", models.CharField(max_length=180, blank=True, default="", db_default="")),
    ]
