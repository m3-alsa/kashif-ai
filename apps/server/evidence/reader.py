"""Standalone parser. No application imports, credentials, network or user paths."""
import csv
from dataclasses import dataclass
import io
from ipaddress import ip_address
import json
import re
import sys
from pathlib import Path
from types import MappingProxyType
from typing import Callable
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

if __package__:
    from . import mapped
else:
    # Isolated Python ignores PYTHONPATH. Only trusted reader modules are mounted.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import mapped

MAX_ISSUES = 200
LIMIT = 16 * 1024 * 1024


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


def port_number(value):
    value = text(value)
    if not value.isascii() or not value.isdigit() or not 1 <= int(value) <= 65535:
        raise ValueError
    return value


def xml_items(content, options):
    """Keep source indexes stable even if a previous element was rejected."""
    root = ET.fromstring(mapped.structured.inventory_xml(content))
    if root.tag != "nmaprun":
        raise ValueError
    for i, host in enumerate(root.findall("host"), 1):
        loc = f"/nmaprun/host[{i}]"
        try:
            address = text(host.find("address").get("addr"))
            status = text(host.find("status").get("state"))
            fields = dict(address=address, status=status)
            paths = dict(address=loc+"/address[1]/@addr", status=loc+"/status/@state")
            # Keep aliases on this host. They do not create additional assets.
            for n, entry in enumerate(host.findall("address"), 1):
                if n > 1:
                    fields[f"address.{n}"] = text(entry.get("addr"))
                    paths[f"address.{n}"] = loc+f"/address[{n}]/@addr"
                if entry.get("addrtype"):
                    fields[f"addrtype.{n}"] = text(entry.get("addrtype"))
                    paths[f"addrtype.{n}"] = loc+f"/address[{n}]/@addrtype"
            for n, entry in enumerate(host.findall("hostnames/hostname"), 1):
                if entry.get("name"):
                    key = "hostname" if n == 1 else f"hostname.{n}"
                    fields[key] = text(entry.get("name"))
                    paths[key] = loc+f"/hostnames/hostname[{n}]/@name"
        except (ValueError, AttributeError):
            yield loc, None
            if options.get("sections") == "hosts_services":
                for j, _ in enumerate(host.findall("ports/port"), 1):
                    yield f"{loc}/ports/port[{j}]", "missing_host"
            continue
        yield loc, ("host", fields, paths)
        if options.get("sections") != "hosts_services":
            continue
        for j, port in enumerate(host.findall("ports/port"), 1):
            path = f"{loc}/ports/port[{j}]"
            try:
                fields = dict(address=address, port=port_number(port.get("portid")),
                              protocol=text(port.get("protocol")), state=text(port.find("state").get("state")))
                if len(fields["protocol"].lower()) > 24:
                    raise ValueError
                paths = dict(address=loc+"/address[1]/@addr", port=path+"/@portid",
                             protocol=path+"/@protocol", state=path+"/state/@state")
                service = port.find("service")
                if service is not None:
                    for attr, field in (("name","service"), ("product","product"), ("version","release")):
                        if service.get(attr):
                            fields[field] = text(service.get(attr))
                            paths[field] = path+"/service/@"+attr
                    for n, entry in enumerate(service.findall("cpe"), 1):
                        fields[f"cpe.{n}"] = text(entry.text)
                        paths[f"cpe.{n}"] = path+f"/service/cpe[{n}]"
                yield path, ("service", fields, paths)
            except (ValueError, AttributeError):
                yield path, None


def valid_endpoint(value):
    """Match the persisted endpoint projection without resolving hosts or following links."""
    try:
        endpoint = urlsplit(value if "://" in value else "//"+value)
        return bool(endpoint.hostname and len(endpoint.hostname) <= 240
                    and not any(c.isspace() for c in endpoint.hostname)
                    and endpoint.port != 0)
    except ValueError:
        return False


TRANSPORTS = {"tcp", "udp", "sctp"}
CVE = re.compile(r"CVE-[0-9]{4}-[0-9]{4,19}", re.I)


def metadata(row, fields, paths, locator):
    """Keep only explicitly supported fields and the exact position of each CVE."""
    info = row.get("info", {})
    if not isinstance(info, dict):
        raise ValueError
    for key in ("name", "severity"):
        if key in info:
            fields["info."+key] = text(info[key])
    transport = row.get("transport")
    if isinstance(transport, str) and transport.lower() in TRANSPORTS:
        fields["transport"] = transport.lower()
    if row.get("ip"):
        value = text(row["ip"])
        ip_address(value)
        fields["ip"] = value
    if row.get("port") not in ("",None):
        fields["port"] = port_number(str(row["port"]))
    paths.update({key:locator+" / "+key for key in fields if key not in paths})
    classification = info.get("classification")
    if not isinstance(classification,dict):
        return
    ids = classification.get("cve-id")
    if not ids:
        return
    multiple = isinstance(ids,list)
    for index, value in enumerate(ids if multiple else [ids]):
        if not CVE.fullmatch(text(value)):
            raise ValueError
        key = f"cve.{index+1}"
        fields[key] = value
        paths[key] = locator+" / info.classification.cve-id"+(f"[{index}]" if multiple else "")


def line_items(content, options):
    for i, line in enumerate(io.StringIO(content), 1):
        if not line.strip():
            continue
        locator = f"line {i}"
        try:
            row = json.loads(line, object_pairs_hook=unique)
            fields = {key: text(row[key]) for key in ("template-id", "matched-at")}
            if not valid_endpoint(fields["matched-at"]):
                yield locator, "invalid_endpoint"
                continue
            paths = {k: locator+" / "+k for k in fields}
            if options.get("retain_metadata") == "true":
                metadata(row, fields, paths, locator)
            yield locator, ("result", fields, paths)
        except (ValueError, TypeError, KeyError, RecursionError):
            yield locator, None


CSV_COLUMNS = ("address_column", "status_column")


def column_mapping(options):
    """Only literal column names from the pinned profile. Never evaluate expressions."""
    if not any(key in options for key in CSV_COLUMNS):
        return None
    names = {}
    for key in CSV_COLUMNS:
        value = options.get(key)
        if (not isinstance(value, str) or value != value.strip()
                or not re.fullmatch(r"[\w .-]{1,80}", value)):
            raise ValueError
        names[key.removesuffix("_column")] = value.casefold()
    if len(set(names.values())) != len(names):
        raise ValueError
    return names


def csv_items(content, options):
    """Resolve only the two inventory columns. Never guess a finding from a host."""
    delimiter = options.get("delimiter", "auto")
    if delimiter == "auto":
        delimiter = ";" if ";" in content.partition("\n")[0] else ","
    if delimiter not in (",", ";"):
        raise ValueError
    rows = csv.reader(io.StringIO(content, newline=""), delimiter=delimiter, strict=True)
    header = [cell.strip() for cell in next(rows, [])]
    names = [cell.casefold() for cell in header]
    mapping = column_mapping(options)
    if mapping is None:
        if sorted(names) != ["address", "status"]:
            raise ValueError
        mapping = {name:name for name in names}
        labels = mapping
    else:
        if not all(names) or len(set(names)) != len(names):
            raise ValueError
        labels = {key:text(header[names.index(name)]) for key,name in mapping.items()}
    indexes = {key:names.index(name) for key,name in mapping.items()}
    for i, row in enumerate(rows, 2):
        if not row:
            continue
        loc = f"record {i}"
        try:
            if len(row) != len(names):
                raise ValueError
            address = text(row[indexes["address"]])
            status = text(row[indexes["status"]]).lower()
            if "%" in address or status not in ("up", "down", "unknown"):
                raise ValueError
            fields = dict(address=str(ip_address(address)), status=status)
        except ValueError:
            yield loc, None
            continue
        yield loc, ("host", fields, {key: loc+" / "+label for key,label in labels.items()})


@dataclass(frozen=True)
class Engine:
    source: str
    media: str
    max_rows: int
    items: Callable
    partial_when: tuple[str, str] | None = None
    allow_empty: bool = False


def registry(*engines):
    """Register trusted bundled code only. User profiles cannot supply callables."""
    entries = {}
    for engine in engines:
        if engine.source in entries:
            raise ValueError("Duplicate reader source")
        entries[engine.source] = engine
    return MappingProxyType(entries)


# XML hosts and selected ports count separately. Share limits with the isolation boundary.
ENGINES = registry(
    Engine("nmap", "application/xml", 10_000, xml_items, ("missing_fields", "flag"), allow_empty=True),
    Engine("nuclei", "application/x-ndjson", 5_000, line_items, ("invalid_lines", "partial_review")),
    Engine("csv", "text/csv", 5_000, csv_items),
    *(Engine(key, media, mapped.LIMIT, mapped.records) for key,media in mapped.MEDIA.items()),
)
MAX_ROWS = {key:engine.max_rows for key,engine in ENGINES.items()}
TYPES = {key:engine.media for key,engine in ENGINES.items()}


def failure(code="invalid_document", locator="file"):
    return dict(state="failed", rows=[], issues=[dict(code=code, locator=locator)])


def parse(source, data, options):
    """Strict rejection drops the entire candidate. Partial results always retain issues."""
    if not data or len(data) > LIMIT:
        return failure("size_limit")
    engine = ENGINES.get(source)
    if engine is None:
        return failure()
    rule = engine.partial_when
    partial = rule is not None and options.get(rule[0]) == rule[1]
    rows, issues = [], []
    try:
        if source in mapped.MEDIA:
            if len(data)>mapped.structured.MAX_BYTES:
                return failure("size_limit")
            mapped.validate(source,options)
            content = data if source=="mapped_xlsx" else data.decode("utf-8-sig")
            for row in engine.items(source,content,options):
                if len(rows)>=engine.max_rows:
                    return failure("row_limit",row["locator"])
                rows.append(row)
            return dict(state="complete",rows=rows,issues=[]) if rows else failure("empty_input")
        for loc, item in engine.items(data.decode("utf-8-sig"), options):
            if item is None or isinstance(item, str):
                code = item or "invalid_record"
                if not partial:
                    return failure(code, loc)
                if len(issues) >= MAX_ISSUES:
                    return failure("issue_limit")
                issues.append(dict(code=code, locator=loc))
            else:
                if len(rows) >= engine.max_rows:
                    return failure("row_limit", loc)
                kind, fields, paths = item
                rows.append(dict(kind=kind, locator=loc, fields=fields, paths=paths))
    except mapped.BadField as error:
        return failure("invalid_record",str(error))
    except (ET.ParseError, ValueError, KeyError, csv.Error, RecursionError):
        return failure()
    if not rows and (issues or not engine.allow_empty):
        return dict(state="failed", rows=[], issues=issues) if issues else failure("empty_input")
    return dict(state="partial" if issues else "complete", rows=rows, issues=issues)


if __name__ == "__main__":
    options = json.loads(sys.stdin.buffer.readline(32768))
    output = parse(sys.argv[1], sys.stdin.buffer.read(LIMIT + 1), options)
    print(json.dumps(output, ensure_ascii=False, separators=(",", ":")))
