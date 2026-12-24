"""Closed-format catalogue for operator-owned, local recovery data."""
from datetime import datetime, time, timedelta, timezone
from hashlib import sha256
import hmac
import json
from uuid import UUID
from zoneinfo import ZoneInfo

DESTINATION = UUID("616ccf90-38a8-420b-9454-936841a1e718")
TARGET = UUID("02a7c823-17df-4877-898c-2af74efb3e94")
RELEASE = "kashif-local-1"


def next_run(after, clock, zone, weekday=None):
    """Use the first valid wall time. Skip a DST gap and never run a folded time twice."""
    tz = ZoneInfo(zone)
    local = after.astimezone(tz)
    if isinstance(clock,str):
        clock = time.fromisoformat(clock)
    for offset in range(15):
        day = local.date()+timedelta(days=offset)
        if weekday and weekday!=day.isoweekday():
            continue
        candidate = datetime.combine(day,clock,tz)
        utc = candidate.astimezone(timezone.utc)
        if utc>after and utc.astimezone(tz).time()==clock:
            return utc
    raise ValueError("Invalid schedule")


def direct(path):
    """Do not follow links or Windows junctions to a different storage tree."""
    if any(part.is_symlink() or part.is_junction() for part in (path,*path.parents)):
        raise ValueError("Linked storage path")
    return path


def fingerprint(path):
    h = sha256()
    with direct(path).open("rb") as data:
        while block:=data.read(1024*1024):
            h.update(block)
    return h.hexdigest()


def material(folder,kind,key):
    if kind not in ("working","report","original"):
        raise ValueError("Unsupported asset")
    return direct(folder/kind/UUID(str(key)).hex)


def seal(folder,ref,cutoff,assets,counts,key):
    """Sign the canonical manifest using a key retained outside the archive."""
    dump = folder/"database.dump"
    manifest = dict(release=RELEASE,ref=str(ref),cutoff=cutoff.isoformat(),assets=assets,
                    counts=counts,database=fingerprint(dump),size=dump.stat().st_size)
    data = json.dumps(manifest,sort_keys=True,separators=(",",":")).encode()
    with (folder/"manifest.json").open("xb") as stream:
        stream.write(data)
    with (folder/"manifest.mac").open("xb") as stream:
        stream.write(hmac.digest(key,data,"sha256"))
    return sha256(data).hexdigest()


def verify(folder,digest,key):
    manifest = direct(folder/"manifest.json").read_bytes()
    if (sha256(manifest).hexdigest()!=digest or not hmac.compare_digest(
            direct(folder/"manifest.mac").read_bytes(),hmac.digest(key,manifest,"sha256"))):
        raise ValueError("Untrusted manifest")
    data = json.loads(manifest)
    if data["release"]!=RELEASE or fingerprint(folder/"database.dump")!=data["database"]:
        raise ValueError("Unsupported or corrupt backup")
    for asset in data["assets"]:
        file = material(folder,asset["kind"],asset["key"])
        if file.stat().st_size!=asset["size"] or fingerprint(file)!=asset["sha256"]:
            raise ValueError("Asset mismatch")
    return data
