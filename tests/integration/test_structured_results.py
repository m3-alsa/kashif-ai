"""R06. Exercise the decoder and the isolated worker's external contract."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from evidence.reader import parse
from evidence.vault import classify

OPTIONS = dict(index_rejected="true",tool="Local review",address="device.host",
               name="title",identifier="id",severity="level",records="report.item")
XML = """<report><item id="X"><device><host>one.example</host></device>
<title>مراجعة</title><level>high</level></item></report>"""
YAML = """---
report:
  item:
    - id: 'X'
      device:
        host: one.example
      title: "مراجعة"
      level: high  # comment
"""


class Structured(unittest.TestCase):
    def test_indexes_and_ambiguous_xml(self):
        doc=XML.replace("one.example</host>","old.example</host><host>one.example</host>")
        options=dict(OPTIONS,identifier="@id")
        result=parse("mapped_xml",doc.encode(),options)
        self.assertEqual(result["issues"][0]["locator"],"/report/item[1] / device.host")
        result=parse("mapped_xml",doc.encode(),dict(options,address="device.host[1]"))
        self.assertEqual(result["rows"][0]["fields"]["address"],"one.example")

    def test_yaml_indentless_list_and_article(self):
        doc="events:\n- id: A\n  host: host.test\n  title: 'مراجعة' # note\n  risk: high\nother: null\n"
        options=dict(OPTIONS,address="host",severity="risk",records="events")
        row,=parse("mapped_yaml",doc.encode(),options)["rows"]
        self.assertEqual(row["fields"]["name"],"مراجعة")
        self.assertEqual(classify("sample.yml",doc.encode()),"application/yaml")

    def test_deep_block_and_aliases_are_rejected_at_admission(self):
        deep="".join(" "*i+"key:\n" for i in range(19))+" "*19+"test"
        for value in (deep,"title: !!str hello","alias: *x","id: 1\nid: 2","list:\n  - &x 1"):
            with self.assertRaises(ValueError):
                classify("sample.yaml",value.encode())

    def test_nested_with_location(self):
        for fmt,doc,options,path in [
            ("xml",XML,dict(OPTIONS,identifier="@id"),"/report/item[1] / @id"),
            ("yaml",YAML,OPTIONS,"report.item[0] / id")]:
            with self.subTest(fmt=fmt):
                self.assertEqual(classify("sample."+fmt,doc.encode()),"application/"+fmt)
                result=parse("mapped_"+fmt,doc.encode(),options)
                self.assertEqual(result["state"],"complete",result["issues"])
                row,=result["rows"]
                self.assertEqual(row["fields"]["identifier"],"X")
                self.assertEqual(row["fields"]["name"],"مراجعة")
                self.assertEqual(row["paths"]["identifier"],path)

    def test_rejection_is_atomic(self):
        for fmt,base,options,docs in [
            ("xml",XML,dict(OPTIONS,identifier="@id"),[
                '<!DOCTYPE report [<!ENTITY x "test">]>'+XML, '<?include href="a"?>'+XML,
                XML.replace("</report>","<item/></report>"),
                XML.replace("</item>","<x>"*18+"</x>"*18+"</item>"),
                XML.replace("</title>","</title><title>ambiguous</title>")]),
            ("yaml",YAML,OPTIONS,[YAML+"    - id: Y\n",YAML+"      id: Y\n",
                YAML+"      test: !unknown x\n",YAML+"      test: &a [*a]\n",
                YAML+"---\nkey: value\n", YAML+"      x: "+"["*20+"1"+"]"*20])]:
            self.assertEqual(parse("mapped_"+fmt,base.encode(),options)["state"],"complete")
            for doc in docs+[base+" "*(8*1024*1024)]:
                result=parse("mapped_"+fmt,doc.encode(),options)
                self.assertEqual(result["state"],"failed",doc[:100])
                self.assertEqual(result["rows"],[])
