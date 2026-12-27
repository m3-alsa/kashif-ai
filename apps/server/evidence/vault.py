"""Bounded local storage. Names supplied by users never take part in a path."""
import csv
from hashlib import sha256
from io import StringIO
import json
import os
from pathlib import Path
import re
from uuid import UUID
from xml.parsers import expat

LIMIT = 16 * 1024 * 1024


def reject(*args):
    raise ValueError("Unsupported input")


def classify(name, data):
    """Structural admission only. No DTD, entity resolution, stylesheet or reader execution."""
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
            parser = expat.ParserCreate()
            parser.StartDoctypeDeclHandler = parser.ExternalEntityRefHandler = reject
            parser.ProcessingInstructionHandler = reject
            parser.Parse(text, True)
            return "application/xml"
        if suffix == ".jsonl":
            for line in StringIO(text):
                if line.strip() and not isinstance(json.loads(line, parse_constant=reject), dict):
                    reject()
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
    except (expat.ExpatError, csv.Error, RecursionError):
        reject()
    reject()


class Vault:
    def __init__(self, root):
        self.root = Path(root)

    def path(self, kind, key):
        if kind not in ("original", "working", "report") or not isinstance(key, UUID):
            raise ValueError("Invalid storage reference")
        folder = self.root / kind
        path = folder / key.hex
        if any(p.is_symlink() or p.is_junction() for p in (self.root, folder, path)):
            raise OSError("Unsafe storage link")
        return path

    def put(self, kind, key, data):
        """Exclusive creation protects earlier receipts even on a key collision."""
        path = self.path(kind, key)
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
