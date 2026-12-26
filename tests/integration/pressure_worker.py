"""S18 harness. Only the disposable samples process sees these sensor readings."""
from pathlib import Path
import sys
from time import sleep
from unittest.mock import patch

from access_probe import check, connection, settings
from django.core.management import call_command
from evidence.vault import Vault
from operations import capacity


def main(root):
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(), current_user")
        check(settings.ENVIRONMENT == "test" and cursor.fetchone() == ("kashif_test", "kashif_test_worker"),
              "Disposable worker required")
    sample, put = capacity.Monitor.sample, Vault.put
    count = 0

    def counters():
        nonlocal count
        count += 1
        ram = 99 if (root/"pause").exists() else 45
        return count * 80, count * 100, ram

    def report(monitor, path):
        previous = count
        sample(monitor, path)
        if count != previous:
            (root/f"{count:05}-{monitor.gate.mode}-{monitor.gate.healthy}.tick").touch()

    def slow_first_copy(vault, kind, key, data):
        # Bound the delay even if the runtime test crashes while the directory lock is held.
        if kind == "working" and not (root/"writing").exists():
            (root/"writing").touch()
            sleep(0.8)
            (root/"resuming").touch()
        return put(vault, kind, key, data)

    with patch.object(capacity, "counters", counters), patch.object(capacity.Monitor, "sample", report), \
            patch.object(Vault, "put", slow_first_copy):
        call_command("samples")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
