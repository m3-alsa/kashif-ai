"""Pinned local data grammars. Never import an extension, evaluate a field or follow a supplied path."""
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re

CATALOG = Path(__file__).resolve().parents[3]/"packages" if __package__ else Path("/")
FILES = ("reader-extensions.json","reader-trust.json")


def check(ok):
    if not ok:
        raise ValueError("Untrusted reader extension")


def unique(items):
    obj = dict(items)
    check(len(obj)==len(items))
    return obj


def discover(entries,trust):
    """A deployment pin is separate from the manifest and from the administrator's publication."""
    check(isinstance(entries,list) and len(entries)<=64 and isinstance(trust,dict))
    found, versions = {}, set()
    for item in entries:
        check(isinstance(item,dict) and item.keys()=={"id","spec"})
        key,spec = item["id"],item["spec"]
        check(type(key) is str and re.fullmatch(r"[a-z][a-z0-9-]{1,47}",key) and key not in found)
        check(isinstance(spec,dict) and spec.keys()=={
            "name","version","format","output","prefix","separator","assignment"})
        check(spec["output"]=="finding-v1" and spec["format"]=="txt")
        check(type(spec["version"]) is int and 1<=spec["version"]<=99999)
        check(type(spec["name"]) is str and re.fullmatch(r"[\w .-]{1,64}",spec["name"])
              and spec["name"].strip()==spec["name"] and spec["name"])
        identity = (spec["name"].casefold(),spec["version"])
        check(identity not in versions)
        versions.add(identity)
        check(type(spec["prefix"]) is str and re.fullmatch(r"[\w .-]{0,32}",spec["prefix"]))
        check(spec["separator"] in ("|",";",",","\t") and spec["assignment"] in ("=",":"))
        digest = sha256(json.dumps(spec,sort_keys=True,separators=(",",":")).encode()).hexdigest()
        check(trust.get(key)==digest)
        found[key] = dict(id=key,digest=digest,**spec)
    return found


def installed():
    try:
        docs = []
        for name in FILES:
            path = CATALOG/name
            check(not path.is_symlink() and path.stat().st_size<=65536)
            docs.append(json.loads(path.read_text("utf8"),object_pairs_hook=unique))
        return discover(*docs)
    except (OSError,RecursionError,UnicodeError):
        raise ValueError("Unavailable catalog") from None


def resolve(options):
    key = options.get("adapter")
    check(isinstance(key,str))
    item = installed().get(key)
    check(item and item["digest"]==options.get("stamp"))
    return item


def pairs(content,spec):
    """One prefixed record per line. Delimiters are single literals, never patterns."""
    for n,line in enumerate(StringIO(content),1):
        if not line.strip():
            continue
        check(len(line)<=16384 and line.startswith(spec["prefix"]))
        row = {}
        for part in line[len(spec["prefix"]):].rstrip("\r\n").split(spec["separator"]):
            name,sep,value = part.partition(spec["assignment"])
            key = name.strip()
            check(sep and len(row)<64 and re.fullmatch(r"[\w -]{1,80}",key) and key not in row)
            row[key] = value
        yield n,row
