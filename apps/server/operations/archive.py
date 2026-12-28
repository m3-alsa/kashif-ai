"""Closed-format catalogue for operator-owned, local recovery data."""
from dataclasses import dataclass
from io import BytesIO
from datetime import datetime, time, timedelta, timezone
from hashlib import sha256
import hmac
import json
from uuid import UUID
from zoneinfo import ZoneInfo

from .protection import encrypt, decrypt

DESTINATION = UUID("616ccf90-38a8-420b-9454-936841a1e718")
TARGET = UUID("02a7c823-17df-4877-898c-2af74efb3e94")
LEGACY = "kashif-local-1"
RELEASE = "kashif-local-2"
MAX_MANIFEST = 64 * 1024 * 1024


@dataclass(frozen=True, repr=False)
class ArchiveKeys:
    current: bytes
    legacy: bytes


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


def seal(folder,ref,cutoff,assets,counts,dump,keys,checkpoint=None,budget=None):
    """Only write encrypted bundles. The catalogue digest identifies ciphertext."""
    manifest = dict(release=RELEASE,ref=str(ref),cutoff=cutoff.isoformat(),assets=assets,
                    counts=counts,database=dump["sha256"],size=dump["size"])
    if checkpoint is not None:
        manifest["checkpoint"] = checkpoint
    data = json.dumps(manifest,sort_keys=True,separators=(",",":")).encode()
    path = direct(folder/"manifest.enc")
    encrypt(BytesIO(data),path,keys.current,"manifest",budget)
    return fingerprint(path)


def manifest_path(folder):
    """Reject mixed formats rather than falling back after a failed authentication."""
    current = direct(folder/"manifest.enc")
    legacy = direct(folder/"manifest.json")
    if current.exists():
        if legacy.exists() or direct(folder/"manifest.mac").exists():
            raise ValueError("Ambiguous archive")
        return current
    return legacy


def read_member(folder,data,keys,output=None,asset=None):
    """Recheck the content while restoring, including after a previous verification."""
    if asset is None:
        path = direct(folder/"database.dump")
        member = "database"
        expected = dict(size=data["size"],sha256=data["database"])
    else:
        path = material(folder,asset["kind"],asset["key"])
        member = asset["kind"]+"/"+UUID(asset["key"]).hex
        expected = dict(size=asset["size"],sha256=asset["sha256"])
    if data["release"]==RELEASE:
        info = decrypt(path,keys.current,member,output)
    elif data["release"]==LEGACY:
        digest = sha256()
        size = 0
        with path.open("rb") as stream:
            while block:=stream.read(1024*1024):
                digest.update(block)
                size += len(block)
                if output is not None:
                    output.write(block)
        info = dict(size=size,sha256=digest.hexdigest())
    else:
        raise ValueError("Unsupported archive")
    if info!=expected:
        raise ValueError("Archive member mismatch")


def verify(folder,digest,keys):
    path = manifest_path(folder)
    if path.stat().st_size>MAX_MANIFEST or fingerprint(path)!=digest:
        raise ValueError("Untrusted manifest")
    if path.name=="manifest.enc":
        payload = BytesIO()
        decrypt(path,keys.current,"manifest",payload)
        manifest = payload.getvalue()
        version = RELEASE
    else:
        manifest = path.read_bytes()
        mac = direct(folder/"manifest.mac")
        if mac.stat().st_size!=32 or not hmac.compare_digest(
                mac.read_bytes(),hmac.digest(keys.legacy,manifest,"sha256")):
            raise ValueError("Untrusted legacy archive")
        version = LEGACY
    data = json.loads(manifest)
    if data["release"]!=version:
        raise ValueError("Unsupported archive")
    read_member(folder,data,keys)
    for asset in data["assets"]:
        read_member(folder,data,keys,asset=asset)
    return data
