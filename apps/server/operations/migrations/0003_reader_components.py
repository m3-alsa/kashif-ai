"""Register existing readers without manufacturing health samples or overwriting history."""
from django.db import migrations


def register(apps, schema_editor):
    readers = apps.get_model("evidence", "ReaderProfile")
    components = apps.get_model("operations", "Component")
    for reader in readers.objects.iterator():
        link = str(reader.pk)
        component = components.objects.filter(kind="reader", settings__reader_profile_id=link).first()
        if component is None:
            components.objects.create(code="reader." + reader.pk.hex, kind="reader",
                release="catalog-1.0", active=reader.active, contract_version=1,
                settings={"reader_profile_id": link})
        elif component.active != reader.active:
            component.active = reader.active
            component.version += 1
            component.save(update_fields=["active", "version"])


class Migration(migrations.Migration):
    dependencies = [("operations", "0002_live"), ("evidence", "0002_receipts")]
    operations = [migrations.RunPython(register, migrations.RunPython.noop)]
