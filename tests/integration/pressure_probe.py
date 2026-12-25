"""S18: preserve real draft edits while a separate worker drains an evidence queue."""
from pathlib import Path
import sys
from time import monotonic, sleep
from uuid import uuid4

from access_probe import api, check, connection, settings
from evidence.models import IntegrityCheck, WorkingCopy
from handoff_probe import office, queue_copy
from operations.models import HealthMeasurement
from workflow.models import Job


def wait_for(condition, reason, seconds=18):
    end = monotonic() + seconds
    while not condition():
        check(monotonic() < end, reason)
        sleep(.05)


def main(root):
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_database(), current_user")
        check(settings.ENVIRONMENT == "test" and cursor.fetchone() == ("kashif_test", "kashif_test_runtime"),
              "Disposable API required")
    team = office()
    case, period, _ = team.activate("S18")
    path = "engagements/" + case["id"]

    def send(route, data, status=201, **kwargs):
        return api(team.analyst, route, data, status, period=period, key=uuid4(), **kwargs)

    def ticks():
        return [p.stem.split("-", 1)[1] for p in sorted(root.glob("*.tick"))]

    def measured(mode):
        return HealthMeasurement.objects.filter(component__code="foundation.samples",
                                                 metrics__admission=mode).exists()

    wait_for(lambda: measured("normal"), "no baseline")
    pause = root/"pause"
    pause.touch()
    wait_for(lambda: measured("paused"), "no severe pressure")
    batch = send(path+"/batches", dict(reference="S18", source="Saved reports", precision_kind="unknown",
                 missing_reason="Synthetic", coverage=["Office"], completeness="partial"))
    copies = [queue_copy(team.analyst, period, batch["id"], n+1, range(256*n, 256*(n+1))) for n in range(8)]
    jobs = Job.objects.filter(pk__in=[job for _, job in copies])
    row = dict(row_id=str(uuid4()), source="nuclei", profile_version_id=team.profile["id"],
               inputs=[dict(role="primary", receipt_id=copies[0][0]["id"])])
    body = dict(name="S18", policy="continue_independent", rows=[row], dependencies=[])
    task = send(path+"/tasks", body)
    route = "tasks/"+task["id"]

    def edit(name):
        nonlocal task
        started = monotonic()
        changed = send(route, dict(body, name=name), 200, method="put", version=task["version"])
        elapsed = monotonic() - started
        current = api(team.analyst, route, period=period)
        check(changed["version"] == current["version"] == task["version"]+1 and current["name"] == name
              and task["rows"] == changed["rows"] and current["rows"][0]["inputs"] == row["inputs"],
              "lost draft version, operation or evidence")
        task = changed
        print(f"S18 {name} saved and reloaded v{task['version']}, PUT with CSRF {elapsed:.3f}s", flush=True)

    edit("Paused")
    check(jobs.filter(state="queued").count() == 8 and not (root/"writing").exists(), "early copy")
    pause.unlink()
    wait_for(lambda: (root/"writing").exists(), "no resumed copy", 24)
    check(not (root/"resuming").exists() and ticks()[-1] == "limited-0", "missed overlap")
    edit("During first copy")
    wait_for(lambda: measured("limited") and jobs.filter(state="done").exists(), "no limited progress")
    check(jobs.filter(state="queued").exists(), "drained before recovery")
    wait_for(lambda: ticks()[-1] == "normal-0", "no normal recovery", 25)
    first = ticks().index("paused-1")
    check(ticks()[first:first+6] == ["paused-1", "paused-2", "limited-0", "limited-1", "limited-2", "normal-0"],
          f"unexpected recovery {ticks()}")
    edit("Recovered")
    wait_for(lambda: jobs.filter(state="done").count() == 8, "copies did not drain")
    wait_for(lambda: HealthMeasurement.objects.filter(component__code="foundation.samples").latest(
        "measured_at").metrics["admission"] == "normal", "health not restored")
    for receipt, job in copies:
        copy = WorkingCopy.objects.get(job_id=job, receipt_id=receipt["id"], state="ready")
        checks = IntegrityCheck.objects.filter(job_id=job, outcome="verified", measured_sha256=receipt["sha256"])
        check(copy.sha256 == receipt["sha256"] and sorted(checks.values_list("copy_kind", flat=True))
              == ["original", "working"], "copy digest or verification count")
    print("S18 simulated sensors, 8 originals and copies verified, 3+3 recovery samples", flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
