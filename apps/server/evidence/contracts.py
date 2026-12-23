"""Allowlist for D04.1. The digest identifies bundled contract data, never executable code."""
from hashlib import sha256
import json
import os
from pathlib import Path

from access.services import Denied

PACKAGES = json.loads((Path(__file__).resolve().parents[3] / "packages/reader-contracts.json")
                      .read_text(encoding="utf-8"))
# E08 is a disposable test contract. Neither development nor demo offers a CSV reader.
if os.environ.get("KASHIF_ENV") == "test":
    PACKAGES["csv"] = json.loads((Path(__file__).resolve().parents[3] / "tests/fixtures/e08-contract.json")
                                 .read_text(encoding="utf-8"))


def expect(condition, field):
    if not condition:
        raise Denied("invalid", 422, field=field)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def validate(source, data):
    """Match exact types, rules and release. Only the size, values and editable subset may vary."""
    package = PACKAGES.get(source)
    expect(package and isinstance(data, dict) and data.keys() == package.keys(), "format")
    immutable = ("format", "reader_release", "contract_version")
    for key in immutable:
        expect(type(data[key]) is type(package[key]) and data[key] == package[key], key)
    spec, local = data["input_spec"], package["input_spec"]
    core = dict(source=source, input_spec=local, **{k:package[k] for k in immutable})
    digest = sha256(canonical(core).encode()).hexdigest()
    expect(digest == package["package_digest"] == data["package_digest"], "package_digest")
    expect(isinstance(spec, dict) and spec.keys() == local.keys(), "input_spec")
    size = spec["max_bytes"]
    expect(type(size) is int and 1 <= size <= local["max_bytes"], "input_spec")
    try:
        expect(canonical(spec) == canonical(dict(local, max_bytes=size)), "input_spec")
    except (ValueError, RecursionError):
        raise Denied("invalid", 422, field="input_spec") from None

    options = {item["key"]:item for item in local["options"]}
    values = {}
    expect(isinstance(data["defaults"], list), "defaults")
    for pair in data["defaults"]:
        expect(isinstance(pair, dict) and pair.keys() == {"key","value"}, "defaults")
        key, value = pair["key"], pair["value"]
        expect(isinstance(key, str) and key in options and key not in values, "defaults")
        rule = options[key]
        choices = ("true","false") if rule["kind"] == "boolean" else rule["choices"]
        expect(value in choices, "defaults")
        values[key] = value
    expect(values.keys() == options.keys(), "defaults")
    # Source location and rejected-line indexing are mandatory for traceability.
    fixed = "preserve_source" if source == "nmap" else "index_rejected"
    expect(values[fixed] == "true", "defaults")
    changes = data["allowed_changes"]
    expect(isinstance(changes, list) and all(isinstance(k, str) and k in options
           and options[k]["editable"] for k in changes) and len(set(changes)) == len(changes),
           "allowed_changes")
    return dict(format=data["format"], reader_release=data["reader_release"],
                contract_version=data["contract_version"], package_digest=digest,
                schema_spec=spec, defaults=values, allowed_changes={"keys":changes})


def inputs(row):
    """Reconstitute exactly what will be validated again under the publication lock."""
    return dict(format=row.format, contract_version=row.contract_version, reader_release=row.reader_release,
                package_digest=row.package_digest, input_spec=row.schema_spec,
                defaults=[dict(key=k, value=v) for k,v in row.defaults.items()],
                allowed_changes=row.allowed_changes["keys"])
