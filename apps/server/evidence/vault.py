"""Bounded local storage. Names supplied by users never take part in a path."""
import csv
from hashlib import sha256
from io import StringIO
import json
import os
from pathlib import Path
import re
import shutil
from uuid import UUID

LIMIT = 16 * 1024 * 1024
MIN_ALLOCATION = 16 * 1024


class CapacityError(OSError):
    """The configured vault budget or host free-space reserve would be crossed."""


class InvalidLine(ValueError):
    """Expose only the physical line number, never the uploaded contents."""
    def __init__(self, line):
        self.line = line
        super().__init__("Invalid JSONL record")


def reject(*args):
    raise ValueError("Unsupported input")


def classify(name, data):
    """Structural admission only. Never resolve entities or load stylesheets."""
    if (not 0 < len(data) <= LIMIT or len(name) > 255 or
            re.search(r'[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]', name)):
        reject()
    suffix = Path(name).suffix.lower()
    if suffix in (".xlsx",".html",".txt"):
        from . import tabular
        from .structured import MAX_BYTES
        if len(data)>MAX_BYTES:
            reject()
        if suffix==".xlsx":
            tabular.inspect_book(data)
            return tabular.XLSX
    text = data.decode("utf-8-sig")
    if "\x00" in text or not text.strip():
        reject()
    try:
        if suffix==".html":
            tabular.html_tables(text)
            return "text/html"
        if suffix==".txt":
            return "text/plain"
        if suffix in (".yaml",".yml"):
            from .structured import MAX_BYTES, yaml_tree
            if len(data)>MAX_BYTES:
                reject()
            yaml_tree(text)
            return "application/yaml"
        if suffix == ".xml":
            from .structured import inventory_xml
            inventory_xml(text)
            return "application/xml"
        if suffix == ".jsonl":
            for number, line in enumerate(StringIO(text), 1):
                try:
                    if line.strip() and not isinstance(json.loads(line, parse_constant=reject), dict):
                        reject()
                except (ValueError, RecursionError):
                    raise InvalidLine(number) from None
            return "application/x-ndjson"
        if suffix == ".json":
            from .mapped import document
            obj = document(text)
            if isinstance(obj,dict) and {"input_spec","package_digest","defaults"} <= obj.keys():
                reject()
            if isinstance(obj,(dict,list)):
                return "application/json"
        if suffix == ".csv":
            header = text.partition("\n")[0]
            rows = csv.reader(StringIO(text, newline=""), delimiter=";" if ";" in header and "," not in header else ",", strict=True)
            width = len(next(rows, []))
            if width >= 2 and all(len(row) == width for row in rows if row):
                return "text/csv"
    except (csv.Error, RecursionError):
        reject()
    reject()


class Vault:
    def __init__(self, root, max_bytes=None, min_free_bytes=0):
        self.root = Path(root)
        self.max_bytes = max_bytes
        self.min_free_bytes = min_free_bytes

    def path(self, kind, key):
        if kind not in ("original", "working", "report") or not isinstance(key, UUID):
            raise ValueError("Invalid storage reference")
        folder = self.root / kind
        path = folder / key.hex
        if any(p.is_symlink() or p.is_junction() for p in (self.root, folder, path)):
            raise OSError("Unsafe storage link")
        return path

    def used_bytes(self):
        """Charge regular members at least one inode-sized unit; ignore links and unrelated names."""
        total = 0
        for kind in ("original", "working", "report"):
            folder = self.path(kind, UUID(int=0)).parent
            if not folder.exists():
                continue
            if folder.is_file():
                # Account for an obstruction without turning an asynchronous
                # copy failure into an unrelated 503 at admission time.
                total += max(folder.stat().st_size, MIN_ALLOCATION)
                continue
            with os.scandir(folder) as entries:
                for entry in entries:
                    if re.fullmatch("[a-f0-9]{32}", entry.name) and entry.is_file(follow_symlinks=False):
                        total += max(entry.stat(follow_symlinks=False).st_size, MIN_ALLOCATION)
        return total

    def free_bytes(self):
        try:
            existing = next(path for path in (self.root, *self.root.parents) if path.exists())
            return shutil.disk_usage(existing).free
        except (OSError, StopIteration, TypeError) as exc:
            raise CapacityError("Storage capacity is unavailable") from exc

    def require_free(self, projected_bytes):
        if projected_bytes < 0 or self.free_bytes() < self.min_free_bytes + projected_bytes:
            raise CapacityError("Storage free-space reserve would be crossed")

    def admit(self, size, reserved_bytes=0):
        """Fail closed at the sink even when a caller omitted higher-level accounting."""
        if size < 0 or reserved_bytes < 0:
            raise CapacityError("Invalid storage allocation")
        allocation = max(size, MIN_ALLOCATION)
        if self.max_bytes is not None and self.used_bytes() + reserved_bytes + allocation > self.max_bytes:
            raise CapacityError("Vault quota would be crossed")
        self.require_free(reserved_bytes + size)

    def put(self, kind, key, data):
        """Exclusive creation protects earlier receipts even on a key collision."""
        path = self.path(kind, key)
        self.admit(len(data))
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
        try:
            with os.fdopen(fd, "wb") as output:
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
        except OSError:
            path.unlink(missing_ok=True)
            raise

    def inspect(self, kind, key, expected):
        """Return the exact bytes measured, never a second read after a successful check."""
        try:
            with self.path(kind, key).open("rb") as source:
                data = source.read(LIMIT + 1)
        except FileNotFoundError:
            return "missing", None, None
        except OSError:
            return "error", None, None
        if len(data) > LIMIT:
            return "error", None, None
        measured = sha256(data).hexdigest()
        if measured != expected:
            return "mismatch", measured, None
        return "verified", measured, data

    def keys(self, kind):
        for path in self.path(kind, UUID(int=0)).parent.glob("*"):
            if re.fullmatch("[a-f0-9]{32}", path.name):
                yield UUID(hex=path.name)
