"""Existing immutable scopes start without network targets."""
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("access", "0006_employee_contacts")]

    operations = [
        migrations.AddField("scopeversion", "targets", models.JSONField(default=list, db_default=[])),
    ]
