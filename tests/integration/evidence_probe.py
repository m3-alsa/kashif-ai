"""Called only by the disposable engagement probe, with a shared private test vault."""
from hashlib import sha256
from time import monotonic, sleep
from uuid import uuid4
from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from dictionary_probe import api, check
from evidence.custody import discrepancies, vault
from evidence.models import Receipt, StorageReservation, WorkingCopy


def exercise(analyst, reviewer, other, case, period):
    check(settings.ENVIRONMENT == "test" and "kashif-check-" in settings.EVIDENCE_ROOT, "unsafe store")
    route = case + "/batches"
    fields = dict(reference="B1", source="Client", precision_kind="unknown", missing_reason="Not recorded",
                  coverage=["Office"], completeness="partial")
    api(analyst, route, dict(fields, observed_at="2026-01-01T10:00:00Z"), 422, period=period, key=uuid4())
    api(reviewer, route, fields, 403, period=period, key=uuid4())
    batch = api(analyst, route, fields, 201, period=period, key=uuid4())
    path = "batches/" + batch["id"] + "/receipts"
    content = b'{"a":1}\n'

    def upload(key, version, data=content, status=201):
        response = analyst.post("/api/v1/" + path, {"file": SimpleUploadedFile("same.jsonl", data)},
            secure=True, headers={"Idempotency-Key": str(key), "X-Period-ID": period,
                "X-Expected-Version": str(version), "X-CSRFToken": api(analyst, "auth/csrf")["csrf_token"]})
        check(response.status_code == status, f"upload expected {status} received {response.status_code}")
        return response.json()

    rejected = upload(uuid4(), 1, b'{}\n\n{"private-value"', 415)
    check(rejected["issues"][0]["path"]=="/file/lines/3" and "private-value" not in str(rejected),
          "unsafe or missing JSONL line number")
    key = uuid4()
    first = upload(key, 1)
    check(upload(key, 1) == first, "retry duplicated receipt")
    upload(key, 1, b'{"a":2}', 409)
    upload(uuid4(), 1, status=409)
    second = upload(uuid4(), 2)
    check(second["number"] != first["number"] and first["sha256"] == sha256(content).hexdigest(), "identity")
    check(api(reviewer, path)["total"] == 2 and api(analyst, route)["items"][0]["version"] == 3, "version")
    actor_id = Receipt.objects.get(pk=first["id"]).submitted_by_id
    retained = StorageReservation.objects.filter(
        actor_id=actor_id, kind__in=("original", "working"), state__in=("reserved", "stored")
    )
    active = StorageReservation.objects.filter(kind__in=("original", "working"),
                                                state__in=("reserved", "stored"))
    limits = (
        ("EVIDENCE_ACTOR_QUOTA_BYTES", sum(retained.values_list("size_bytes", flat=True))),
        ("EVIDENCE_ENGAGEMENT_QUOTA_BYTES", sum(active.filter(
            engagement_id=Receipt.objects.get(pk=first["id"]).engagement_id
        ).values_list("size_bytes", flat=True))),
        ("EVIDENCE_VAULT_QUOTA_BYTES", vault().used_bytes()),
    )
    for setting, boundary in limits:
        previous = getattr(settings, setting)
        original_keys = set(vault().keys("original"))
        setattr(settings, setting, boundary)
        try:
            upload(uuid4(), 3, status=409)
            check(Receipt.objects.filter(batch_id=batch["id"]).count() == 2, "quota created receipt")
            check(set(vault().keys("original")) == original_keys, "quota created original")
        finally:
            setattr(settings, setting, previous)
    ref = "receipts/" + first["id"]
    check(api(analyst, ref) == first and "storage_key" not in first, "receipt")
    api(other, ref, expected=404)
    api(analyst, ref + "/file", expected=403, period=str(uuid4()))
    def download():
        return analyst.get("/api/v1/" + ref + "/file", secure=True, headers={"X-Period-ID": period})
    check(download().content == content, "download changed bytes")

    def prepare(state):
        request_key = uuid4()
        def submit():
            return api(analyst, ref + "/copies", {"reason":"Prepare for review"}, 202,
                       period=period, key=request_key)
        queued = submit()
        check(queued == submit(), "duplicate job")
        end = monotonic() + 12
        while monotonic() < end:
            result = api(analyst, "jobs/" + queued["job_id"], period=period)
            if result["state"] == state:
                return
            sleep(.15)
        raise AssertionError(result)

    store = vault()
    blocked = store.root / "working"
    blocked.touch(exist_ok=False)
    try:
        prepare("failed")
    finally:
        blocked.unlink()
    prepare("done")
    quota = settings.EVIDENCE_ACTOR_QUOTA_BYTES
    settings.EVIDENCE_ACTOR_QUOTA_BYTES = sum(StorageReservation.objects.filter(
        actor_id=actor_id, kind__in=("original", "working"), state__in=("reserved", "stored")
    ).values_list("size_bytes", flat=True))
    try:
        copies_before = WorkingCopy.objects.filter(receipt_id=first["id"]).count()
        api(analyst, ref + "/copies", {"reason":"Over actor quota"}, 409, period=period, key=uuid4())
        check(WorkingCopy.objects.filter(receipt_id=first["id"]).count() == copies_before,
              "quota queued working copy")
    finally:
        settings.EVIDENCE_ACTOR_QUOTA_BYTES = quota
    checks = api(analyst, ref + "/integrity")["items"]
    check({r["ordinal"]:r["outcome"] for r in checks} == {None:"verified", 1:"error", 2:"verified"}, f"history: {checks}")
    original = store.path("original", Receipt.objects.get(pk=first["id"]).storage_key)
    original.write_bytes(content.replace(b"1", b"2"))
    check(download().status_code == 409, "changed bytes released")
    prepare("failed")
    check(api(analyst, ref + "/integrity")["items"][1]["outcome"] == "mismatch", "missing failure")
    check(api(analyst, path)["total"] == 2, "new receipt on retry")
    print("D06.1: receipt replay, identity, copy failure/retry and changed original blocked OK", flush=True)
    orphan = uuid4()
    store.put("original", orphan, content)
    check(discrepancies()["unlinked_originals"] == 1, "orphan not detected")
    store.path("original", orphan).unlink()
    original.unlink()
    check(discrepancies()["missing_originals"] == 1, "lost original not detected")
    check(download().status_code == 409, "lost original released")
    return download
