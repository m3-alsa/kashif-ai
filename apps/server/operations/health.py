"""Local worker measurements and bundled format self-tests, independent of user files."""
import os
from pathlib import Path
from .capacity import Monitor
from time import monotonic, process_time

from django.conf import settings
from django.utils import timezone

from access.services import Denied
from evidence.contracts import PACKAGES, validate
from evidence.models import ReaderProfile
from evidence.vault import classify
from .models import Component, HealthMeasurement
from .public import seconds
from .registry import measured


def resident_bytes():
    """Current process working set. Unsupported platforms report an absent measurement."""
    try:
        if os.name == "nt":
            import ctypes as c
            class Counters(c.Structure):
                _fields_ = [("size", c.c_ulong), ("faults", c.c_ulong),
                            ("peak", c.c_size_t), ("resident", c.c_size_t),
                            ("other", c.c_size_t * 6)]
            info = Counters()
            info.size = c.sizeof(info)
            if c.windll.psapi.GetProcessMemoryInfo(c.c_void_p(-1), c.byref(info), info.size):
                return info.resident
        elif Path("/proc/self/statm").exists():
            return int(Path("/proc/self/statm").read_text().split()[1]) * os.sysconf("SC_PAGE_SIZE")
    except (OSError, ValueError, IndexError, AttributeError):
        pass
    return None


def self_test(row, source):
    """Verify only the deployed catalog contract and structural format admission."""
    try:
        package = PACKAGES[source]
        validate(source, package)
        if (package["reader_release"], package["contract_version"]) != (row.release, row.contract_version):
            return "degraded"
        if package["format"]=="xlsx":
            classify("check.xlsx",(Path(__file__).resolve().parents[3]/"packages/reader-example.xlsx").read_bytes())
            return "ready"
        name, data = {"csv": ("check.csv", b"address,status\n"), "xml": ("check.xml", b"<nmaprun/>"),
                      "txt": ("check.txt", b"host|name\n"),
                      "html": ("check.html", b"<table><tr><td>host</td></tr></table>"),
                      "json": ("check.json", b'[{}]'),
                      "yaml": ("check.yaml", b'field: check\n'),
                      "jsonl": ("check.jsonl", b'{"type":"check"}')}[package["format"]]
        classify(name, data)
        return "ready"
    except (Denied, KeyError, ValueError, TypeError, OSError):
        return "unavailable"


class Sampler:
    def __init__(self):
        self.started = timezone.now()
        self.wall, self.cpu = monotonic(), process_time()
        self.next_tick = 0
        self.monitor = Monitor()

    def tick(self):
        """Sample at most once per interval even when multiple schedulers are running."""
        from django.db import connection, transaction
        self.monitor.sample(settings.EVIDENCE_ROOT)
        if monotonic() < self.next_tick:
            return
        self.next_tick = monotonic() + 3
        stamp = timezone.now()
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_try_advisory_xact_lock(41062)")
                if not cursor.fetchone()[0]:
                    return
            readers = {str(pk): source for pk, source in ReaderProfile.objects.values_list("pk", "source")}
            for row in measured().filter(kind="reader"):
                if not row.last_time or (stamp-row.last_time).total_seconds() >= seconds(row.settings, "sample_interval_seconds"):
                    source = readers.get(row.settings.get("reader_profile_id"))
                    HealthMeasurement.objects.create(component=row, readiness=self_test(row, source),
                        measured_at=stamp, metrics={"scope": "catalog_format"})
            worker, _ = Component.objects.get_or_create(code="foundation.samples",
                defaults=dict(kind="worker", release="samples-1", contract_version=1, settings={}))
            last = HealthMeasurement.objects.filter(component=worker).order_by("-measured_at").first()
            metrics = self.monitor.metrics
            if (last and last.measured_at>=self.started and last.metrics.get("admission")==metrics["admission"]
                    and (stamp-last.measured_at).total_seconds()<30):
                return
            wall, cpu = monotonic(), process_time()
            usage = (cpu-self.cpu) * 100 / ((wall-self.wall) * (os.cpu_count() or 1))
            self.wall, self.cpu = wall, cpu
            HealthMeasurement.objects.create(component=worker, measured_at=stamp,
                readiness="ready" if metrics["admission"]=="normal" else "degraded",
                cpu_pct=round(min(100, usage), 4),memory_bytes=resident_bytes(),free_bytes=metrics["free_bytes"],
                metrics={"scope":"sample_worker","service_started":self.started.isoformat(),**metrics})
