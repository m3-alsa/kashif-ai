"""Offline KEV CSV parser. No evaluation, outbound lookups or publication here."""
import csv
import io
import re
from collections import defaultdict
from datetime import date

MAX_BYTES = 8 * 1024 * 1024
MAX_ROWS = 20_000
KEY = re.compile(r"CVE-[0-9]{4}-[0-9]{4,19}")


def check_date(value):
    if value:
        try:
            return date.fromisoformat(value).isoformat() == value
        except ValueError:
            return False
    return True


def inspect_csv(data):
    """Reject ambiguous structure before comparing any rows to the catalog."""
    if len(data) > MAX_BYTES or b"\0" in data:
        raise ValueError("Invalid file")
    content = data.decode("utf-8-sig")
    delimiter = ";" if ";" in content.partition("\n")[0] else ","
    reader = csv.reader(io.StringIO(content, newline=""), delimiter=delimiter, strict=True)
    try:
        columns = [name.strip() for name in next(reader, [])]
        canonical = {k.casefold(): k for k in (
            "cveID", "vendorProject", "product", "vulnerabilityName", "dateAdded",
            "shortDescription", "requiredAction", "dueDate", "knownRansomwareCampaignUse", "notes", "cwes",
        )}
        columns = [canonical.get(name.casefold(), name) for name in columns]
        if ("cveID" not in columns or len(columns) > 32 or
                len(set(name.casefold() for name in columns)) != len(columns) or
                any(not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{0,63}", name) for name in columns)):
            raise ValueError("Invalid columns")
        rows = []
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not cells:
                continue
            if len(rows) >= MAX_ROWS or len(cells) != len(columns):
                raise ValueError("Unexpected row size")
            values = dict(zip(columns, (cell.strip() for cell in cells), strict=True))
            key = values["cveID"].upper()
            values["cveID"] = key
            error = None
            if not KEY.fullmatch(key):
                error = "Invalid or missing cveID"
            elif any(len(cell) > 16000 for cell in cells):
                error = "Cell exceeds 16000 characters"
            elif not all(check_date(values.get(name)) for name in ("dateAdded", "dueDate")):
                error = "Expected a real calendar date in YYYY-MM-DD"
            rows.append((line, key, values, error))
    except csv.Error as exc:
        raise ValueError("Malformed CSV") from exc
    if not rows:
        raise ValueError("No records")
    return rows


def compare_rows(records, current):
    """Classify once. Never choose a winner when one key has conflicting values."""
    variants = defaultdict(set)
    for _, key, values, error in records:
        if KEY.fullmatch(key):
            variants[key].add(tuple(values.items()))
    seen = set()
    result = []
    for index, (line, key, values, error) in enumerate(records, 1):
        if not error and len(variants[key]) > 1:
            error = "Conflicting values for the same cveID"
        before = current.get(key)
        if error:
            disposition = "reject"
        elif key in seen or values == before:
            disposition = "duplicate"
        elif before is None:
            disposition = "add"
        else:
            disposition = "update"
        seen.add(key)
        result.append(dict(ordinal=index, line=line, external_key=key[:160] or None,
                           disposition=disposition, before=before, after=values, reason=error))
    return result
