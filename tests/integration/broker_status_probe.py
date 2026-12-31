"""Observe the same disposable worker before and after the broker resumes."""
import sys
from time import monotonic, sleep
from uuid import uuid4

from access_probe import api, check, connection, settings
from evidence.contracts import PACKAGES
from operations.models import HealthMeasurement
from workflow import sample
from workflow.draft_input import PREVIEWS
from workflow.models import Effect, Job, OutboxEvent, Task


def queue_training(write, analyst, case, period):
    """Queue one existing synthetic preview while AMQP cannot accept it."""
    reader = write("readers", dict(code="outage.xml", name="Training XML", source="nmap"))
    profile = write("readers/"+reader["id"]+"/versions", PACKAGES["nmap"], version=reader["version"])
    write("profiles/"+profile["id"]+"/transition", dict(reason="Fixture", state="published"),
          200, profile["version"])
    row = dict(row_id=str(uuid4()), source="nmap", profile_version_id=profile["id"],
               inputs=[dict(role="primary", receipt_id=PREVIEWS["nmap"])])
    body = dict(name="Broker recovery", policy="wait", rows=[row], dependencies=[])
    draft = api(analyst, case+"/tasks", body, 201, period=period, key=uuid4())
    route = "tasks/"+draft["id"]+"/sample"
    key = uuid4()
    def start():
        return api(analyst, route, dict(scenario="normal"), 201, period=period, key=key, version=1)
    check(start() == start(), "queued training request was duplicated")


def main(expected):
    with connection.cursor() as cur:
        cur.execute("SELECT current_database(), current_user")
        check(settings.ENVIRONMENT == "test" and cur.fetchone() == ("kashif_test", "kashif_test_runtime"),
              "unsafe broker test target")
    measurements = HealthMeasurement.objects.filter(component__code="foundation.broker")
    end = monotonic() + 45
    while monotonic() < end:
        row = measurements.order_by("-measured_at").first()
        if row and row.readiness == expected:
            root = Job.objects.get(owner_type=sample.ROOT)
            task = Task.objects.get(pk=root.owner_ref)
            effects = Effect.objects.filter(job__operation_id__in=task.operation_set.values("pk"))
            if expected == "ready":
                check(measurements.filter(readiness="unavailable", measured_at__lt=row.measured_at).exists(),
                      "missing earlier outage")
                if root.state != "done":
                    sleep(.5)
                    continue
                check(task.state == "completed" and effects.count() == 1, "missing or duplicate effect")
            else:
                check(not measurements.filter(readiness="ready").exists(), "broker unexpectedly available")
                check(root.state == task.state == "queued" and not effects.exists(), "advanced during outage")
                check(OutboxEvent.objects.filter(job=root, confirmed_at=None).count() == 1,
                      "missing or duplicated pending message")
            print("Broker status verified:", expected, flush=True)
            return
        sleep(.5)
    raise AssertionError("Missing broker measurement: " + expected)


if __name__ == "__main__":
    main(sys.argv[1])
