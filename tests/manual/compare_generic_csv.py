"""Optional I04 parser-only measurement. No accounts, network, server, uploads or database."""
from collections import Counter
import hashlib
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO
import json
from pathlib import Path
import sys
from time import perf_counter_ns
from types import ModuleType
from unittest.mock import patch


FIXTURES = Path(__file__).resolve().parents[1] / "fixtures/comparison"
SOURCE_HASH = "46805c4b182d6be1ed8bf6adf0f4ad3f5784a6986991ed9c6d325c6ec5d6e769"
MAPPING = dict(tool="Review", index_rejected="true", address="CloudResourceId",
               identifier="References", name="Title", severity="Severity",
               description="Description", evidence="Date")
EXPECTED = {"a1": ["A01", "A01", "A02", "A03"], "a2": ["A02", "A04"],
            "b1": ["B01", "B01", "B02", "B03"], "b2": ["B02", "B04"]}


def offline(event, args):
    if event.startswith(("socket.", "subprocess.")):
        raise RuntimeError(event)


class Finding:
    """Only the attributes touched by the five fixtures, without persistence or Django hooks."""
    def __init__(self, **values):
        self.__dict__.update(values)
        self.unsaved_endpoints = []
        self.unsaved_vulnerability_ids = None
        self.unsaved_cwes = None


def unused(*args, **kwargs):
    raise AssertionError("Unexpected fixture dependency")


def module(name, **attrs):
    stub = ModuleType(name)
    vars(stub).update(attrs)
    return stub


def reference(root):
    source = root / "dojo/tools/generic/csv_parser.py"
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_HASH:
        raise RuntimeError("Reference differs from the reviewed local file")
    stubs = [module("cvss", parser=unused), module("dojo.finding.cwe", cwe_number=unused, parse_cwes=unused),
             module("dojo.location.feature", locations_enabled=lambda: False),
             module("dojo.models", Endpoint=unused, Finding=Finding),
             module("dojo.tools.locations", LocationData=unused)]
    spec = spec_from_file_location("reference_csv", source)
    parser = module_from_spec(spec)
    with patch.dict(sys.modules, {s.__name__: s for s in stubs}):
        spec.loader.exec_module(parser)
    return parser.GenericCSVParser()


def validate(name, parsed, side):
    if name == "unmapped":
        if side == "kashif":
            assert parsed == {"state": "failed", "rows": [],
                              "issues": [{"code": "invalid_record", "locator": "record 2 / Severity"}]}
            return parsed
        assert len(parsed) == 1 and parsed[0].severity == "Info"
        return {"severity": parsed[0].severity}
    ids = EXPECTED[name]
    if side == "kashif":
        assert parsed["state"] == "complete" and parsed["issues"] == []
        rows = parsed["rows"]
        assert [r["fields"]["identifier"] for r in rows] == ids
        assert all(row["paths"]["evidence"] == f"record {i} / Date" for i, row in enumerate(rows, 2))
        return [(r["fields"]["identifier"], r["fields"]["severity"], r["fields"]["evidence"],
                 r["fields"]["name"]) for r in rows]
    assert len(parsed) == len(set(ids))
    assert {r.references: r.nb_occurences for r in parsed} == Counter(ids)
    return [(r.references, r.severity.lower(), r.date.isoformat(), r.title)
            for r in parsed for _ in range(r.nb_occurences)]


def main(source, server):
    if not __debug__:
        raise ValueError("Keep assertions enabled")
    sys.addaudithook(offline)
    import dateutil
    sys.path.insert(0, str(server))
    from evidence.reader import parse
    parser = reference(source)
    report = {"dateutil": dateutil.__version__, "ref_sha256": SOURCE_HASH, "samples": {}}
    for name in [*EXPECTED, "unmapped"]:
        raw = (FIXTURES / (name + ".csv")).read_bytes()
        results, times = {}, {"kashif": [], "reference": []}
        # One untimed cold pass. Alternate first side, retaining the six paired raw observations.
        for round_no in range(7):
            order = ("kashif", "reference")
            for side in order if round_no % 2 else reversed(order):
                stream = BytesIO(raw)
                start = perf_counter_ns()
                if side == "kashif":
                    parsed = parse("mapped_csv", raw, MAPPING)
                else:
                    parsed = parser._get_findings_csv(stream)
                elapsed = perf_counter_ns() - start
                results[side] = validate(name, parsed, side)
                if round_no:
                    times[side].append(elapsed)
            if name != "unmapped":
                assert results["kashif"] == results["reference"]
        report["samples"][name] = {"sha256": hashlib.sha256(raw).hexdigest(),
                                   "times_ns": times, "last": results}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
