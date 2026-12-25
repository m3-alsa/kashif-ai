"""Standalone parser. No application imports, credentials, network or user paths."""
import csv
import io
from ipaddress import ip_address
import json
import sys
from xml.etree import ElementTree as ET

# Each XML host and each selected port produce separate observations.
# Both the isolated parser and its caller must enforce the same family limit.
MAX_ROWS = {"nmap": 10_000, "nuclei": 5_000, "csv": 5_000}
MAX_ISSUES = 200
LIMIT = 16 * 1024 * 1024
TYPES = {"nmap": "application/xml", "nuclei": "application/x-ndjson", "csv": "text/csv"}


def unique(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError
    return dict(pairs)


def text(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 240:
        raise ValueError
    if any(ord(c) < 32 or 0xd800 <= ord(c) <= 0xdfff for c in value):
        raise ValueError
    return value.strip()


def xml_items(content, options):
    """Keep source indexes stable even if a previous element was rejected."""
    if "<!DOCTYPE" in content or "\x00" in content:
        raise ValueError
    root = ET.fromstring(content)
    if root.tag != "nmaprun":
        raise ValueError
    for i, host in enumerate(root.findall("host"), 1):
        loc = f"/nmaprun/host[{i}]"
        try:
            address = text(host.find("address").get("addr"))
            status = text(host.find("status").get("state"))
        except (ValueError, AttributeError):
            yield loc, None
            continue
        yield loc, ("host", dict(address=address, status=status),
                    dict(address=loc+"/address[1]/@addr", status=loc+"/status/@state"))
        if options.get("sections") != "hosts_services":
            continue
        for j, port in enumerate(host.findall("ports/port"), 1):
            path = f"{loc}/ports/port[{j}]"
            try:
                fields = dict(address=address, port=text(port.get("portid")),
                              protocol=text(port.get("protocol")), state=text(port.find("state").get("state")))
                if not fields["port"].isascii() or not fields["port"].isdigit() or not 1 <= int(fields["port"]) <= 65535:
                    raise ValueError
                paths = dict(address=loc+"/address[1]/@addr", port=path+"/@portid",
                             protocol=path+"/@protocol", state=path+"/state/@state")
                service = port.find("service")
                if service is not None:
                    for attr, field in (("name","service"), ("product","product"), ("version","release")):
                        if service.get(attr):
                            fields[field] = text(service.get(attr))
                            paths[field] = path+"/service/@"+attr
                yield path, ("service", fields, paths)
            except (ValueError, AttributeError):
                yield path, None


def line_items(content, options):
    for i, line in enumerate(io.StringIO(content), 1):
        if not line.strip():
            continue
        locator = f"line {i}"
        try:
            row = json.loads(line, object_pairs_hook=unique)
            fields = {key: text(row[key]) for key in ("template-id", "matched-at")}
            if options.get("retain_metadata") == "true":
                info = row.get("info", {})
                if not isinstance(info, dict):
                    raise ValueError
                for key in ("name", "severity"):
                    if key in info:
                        fields["info."+key] = text(info[key])
            yield locator, ("result", fields, {k: locator+" / "+k for k in fields})
        except (ValueError, TypeError, KeyError, RecursionError):
            yield locator, None


def csv_items(content, options):
    """Resolve only the two inventory columns. Never guess a finding from a host."""
    delimiter = options.get("delimiter", "auto")
    if delimiter == "auto":
        delimiter = ";" if ";" in content.partition("\n")[0] else ","
    if delimiter not in (",", ";"):
        raise ValueError
    rows = csv.reader(io.StringIO(content, newline=""), delimiter=delimiter, strict=True)
    names = [cell.strip().casefold() for cell in next(rows, [])]
    if sorted(names) != ["address", "status"]:
        raise ValueError
    for i, row in enumerate(rows, 2):
        if not row:
            continue
        loc = f"record {i}"
        try:
            values = dict(zip(names, row, strict=True))
            address = text(values["address"])
            status = text(values["status"]).lower()
            if "%" in address or status not in ("up", "down", "unknown"):
                raise ValueError
            fields = dict(address=str(ip_address(address)), status=status)
        except ValueError:
            yield loc, None
            continue
        yield loc, ("host", fields, {key: loc+" / "+key for key in names})


def failure(code="invalid_document", locator="file"):
    return dict(state="failed", rows=[], issues=[dict(code=code, locator=locator)])


def parse(source, data, options):
    """Strict rejection drops the entire candidate. Partial results always retain issues."""
    if not data or len(data) > LIMIT:
        return failure("size_limit")
    partial = {"nmap": options.get("missing_fields") == "flag",
               "nuclei": options.get("invalid_lines") == "partial_review"}.get(source, False)
    rows, issues = [], []
    try:
        items = {"nmap": xml_items, "nuclei": line_items, "csv": csv_items}[source]
        for loc, item in items(data.decode("utf-8-sig"), options):
            if not item:
                if not partial:
                    return failure("invalid_record", loc)
                if len(issues) >= MAX_ISSUES:
                    return failure("issue_limit")
                issues.append(dict(code="invalid_record", locator=loc))
            else:
                if len(rows) >= MAX_ROWS[source]:
                    return failure("row_limit", loc)
                kind, fields, paths = item
                rows.append(dict(kind=kind, locator=loc, fields=fields, paths=paths))
    except (ET.ParseError, ValueError, KeyError, csv.Error, RecursionError):
        return failure()
    if not rows and (issues or source != "nmap"):
        return dict(state="failed", rows=[], issues=issues) if issues else failure("empty_input")
    return dict(state="partial" if issues else "complete", rows=rows, issues=issues)


if __name__ == "__main__":
    options = json.loads(sys.stdin.buffer.readline(4096))
    output = parse(sys.argv[1], sys.stdin.buffer.read(LIMIT + 1), options)
    print(json.dumps(output, ensure_ascii=False, separators=(",", ":")))
