"""Local-only worker and publisher. No arbitrary task names, inputs or targets."""
from time import monotonic, sleep
from uuid import uuid4

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from workflow import broker, jobs
from workflow.models import Job, OutboxEvent


class Command(BaseCommand):
    help = "Run the local foundation workload"

    def add_arguments(self, parser):
        parser.add_argument("mode", choices=["submit", "publisher", "worker", "status"])
        parser.add_argument("--once", action="store_true")

    def handle(self, *args, mode, **options):
        if mode == "submit":
            self.stdout.write(str(jobs.submit(uuid4())))
            return
        if mode == "status":
            pending = OutboxEvent.objects.filter(topic=jobs.QUEUE, confirmed_at=None).count()
            completed = Job.objects.filter(owner_type=jobs.OWNER, state="done").count()
            self.stdout.write(f"broker={broker.probe()} pending={pending} completed={completed}")
            return
        worker = uuid4()
        self.stdout.write(f"{mode} contract={jobs.VERSION}")
        next_sample = 0
        while True:
            close_old_connections()
            if mode == "publisher":
                if monotonic() >= next_sample:
                    broker.probe()
                    jobs.reconcile()
                    next_sample = monotonic() + 15
                status = broker.publish_one()
            else:
                try:
                    status = broker.consume_one(worker)
                except broker.TRANSPORT_ERRORS:
                    status = "disconnected"
            if status != "idle" or options["once"]:
                self.stdout.write(status)
            if options["once"]:
                return
            if status not in ("confirmed", "done", "duplicate"):
                sleep(1)
