"""Saved tool outputs only. No subprocess, database or network."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from evidence.reader import parse


PROFILE = dict(tool="Office Review", address="host", identifier="code", name="title",
               severity="risk", port="port", description="details", recommendation="fix",
               cve="ref", evidence="proof", level_high="urgent", index_rejected="true")
SAMPLE = {"host":"SERVER.EXAMPLE", "port":443, "code":" A-12 ", "title":"مراجعة",
          "risk":"Urgent", "details":"A description", "fix":"Review configuration",
          "ref":"cve-2024-1234", "proof":"Line 1", "secret":"private"}


class MappedResults(unittest.TestCase):
    def test_contract_preserves_raw_and_provenance(self):
        from evidence.mapped import normalize
        row = normalize(SAMPLE, PROFILE, "record 2")
        self.assertEqual(row["kind"], "result")
        self.assertEqual(row["fields"], dict(tool="Office Review", identifier="A-12",
            address="server.example", name="مراجعة", severity="high", port="443",
            description="A description", recommendation="Review configuration",
            cve="CVE-2024-1234", evidence="Line 1"))
        self.assertEqual(row["raw"]["severity"], "Urgent")
        self.assertEqual(row["raw"]["port"], 443)
        self.assertEqual(row["raw"]["identifier"], " A-12 ")
        self.assertEqual(row["paths"]["severity"], "record 2 / risk")
        self.assertEqual(row["paths"]["tool"], "profile / tool")
        self.assertEqual(row["fields"].keys(), row["paths"].keys())
        self.assertNotIn("private", str(row))

    def test_identity_is_scoped_to_tool_and_location(self):
        from findings.mapped_results import identity
        fields = dict(tool="Office", identifier="A", address="host.example", port="443")
        key = identity("case", fields)
        self.assertEqual(key, identity("case", dict(fields, name="Renamed")))
        self.assertNotEqual(key, identity("other", fields))
        for changes in (dict(tool="Different"), dict(port="80"), dict(identifier="B"),
                        dict(address="another.example")):
            self.assertNotEqual(key[0], identity("case", dict(fields, **changes))[0])

    def test_reject_at_the_mapped_field(self):
        from evidence.mapped import normalize
        for key,value in (("code",None), ("risk",False), ("port",0), ("port",65536),
                          ("host","https://user:secret@host"), ("title",[]), ("ref","bad")):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "record 2 / "+key):
                normalize(dict(SAMPLE, **{key:value}), PROFILE, "record 2")

    def test_csv_json_and_json_lines_agree(self):
        from evidence.isolation import checked
        csv = ",".join(SAMPLE)+"\n"+",".join(map(str,SAMPLE.values()))
        nested = {"records":[dict(SAMPLE, device={"addresses":[SAMPLE["host"]]})]}
        results = []
        for source,raw,options,path in [
            ("mapped_csv",csv,PROFILE,"record 2 / host"),
            ("mapped_jsonl","\n"+json.dumps(SAMPLE),PROFILE,"line 2 / host"),
            ("mapped_json",json.dumps(nested),dict(PROFILE,records="records",address="device.addresses[0]"),
             "records[0] / device.addresses[0]")]:
            result = checked(parse(source,raw.encode(),options),source)
            self.assertEqual(result["state"],"complete",result["issues"])
            self.assertEqual(result["rows"][0]["paths"]["address"],path)
            results.append(result["rows"][0]["fields"])
        self.assertEqual(results[0],results[1])
        self.assertEqual(results[0],results[2])

    def test_ambiguous_or_missing_data_cannot_partially_apply(self):
        line = json.dumps(SAMPLE)
        for source, raw in (("mapped_csv","host,host\nx,y"), ("mapped_json",'{"a":1,"a":2}'),
                            ("mapped_jsonl",line+'\n'+line.replace('"risk":','"risk":"low","risk":')),
                            ("mapped_jsonl",line+"\n{}")):
            result = parse(source,raw.encode(),PROFILE)
            self.assertEqual(result["state"],"failed")
            self.assertFalse(result["rows"])
        self.assertEqual(result["issues"][0]["locator"], "line 2 / host")
        for path in ("a..b","a[-1]","a[10000]","a.*","a[0:2]","a."*20+"b"):
            self.assertEqual(parse("mapped_json",line.encode(),dict(PROFILE,port=path))["state"],"failed")
