"""Versioned drafts and immutable references. No Django or customer data needed."""
from io import BytesIO
from zipfile import ZipFile
from xml.etree import ElementTree as ET
from pathlib import Path
import sys
import unittest
from uuid import uuid4

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from reviews.document import legacy, validate
from word_probe import sample, render, verify, W

PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="


class Document(unittest.TestCase):
    def setUp(self):
        self.snapshot,self.item,self.receipt = (str(uuid4()) for _ in range(3))
        self.doc = legacy(self.snapshot)

    def check(self, doc, text="Reviewed"):
        return validate(doc,self.snapshot,{self.item},{self.receipt},text)

    def test_layout_has_independent_order_and_snapshot(self):
        draft = legacy(self.snapshot)
        draft["sections"].reverse()
        self.assertNotEqual(draft,self.doc)
        self.assertEqual(self.check(draft),draft)
        draft["sections"].insert(0,dict(id="tbl",kind="table",rows=[["Name","Value"],["متابعة","2"]]))
        self.assertEqual(self.check(draft),draft)

    def test_rejects_unknown_schema_references_controls_and_dynamic_overrides(self):
        for change in (dict(snapshot_id=str(uuid4())),dict(schema=True),dict(schema=2),dict(sections=[]),dict(code="ignored")):
            with self.assertRaises(ValueError):
                self.check(dict(self.doc,**change))
        for bad in [dict(id="summary",kind="text",text="Duplicate"),dict(id="x",kind="page_break",text="A"),
                    dict(id="x",kind="findings",item_ids=[str(uuid4())]),dict(id="x",kind="findings",text="forged"),
                    dict(id="x",kind="table",rows=[["A","B"],["C"]]),dict(id="x",kind="text",text="a\0b"),
                    dict(id="x",kind="image",image="https://example.test/remote.png"),
                    dict(id="x",kind="image",image="data:image/png;base64,AAAA"),dict(id="x",kind="unknown")]:
            with self.subTest(bad=bad),self.assertRaises(ValueError):
                self.check(dict(self.doc,sections=[*self.doc["sections"],bad]))

    def test_marks_use_utf16_without_splitting_surrogates(self):
        section = dict(id="review",kind="text",text="A🙂B",marks=[dict(start=1,end=3,bold=True)])
        self.doc["sections"].append(section)
        self.assertEqual(self.check(self.doc),self.doc)
        section["marks"][0]["end"]=2
        with self.assertRaises(ValueError):
            self.check(self.doc)

    def test_reordered_draft_embeds_images_and_preserves_old_file(self):
        body = sample()
        old = render(body)
        doc = legacy(self.snapshot)
        doc["sections"][1:1] = [
            dict(id="lead",kind="text",text="Reviewer draft",marks=[dict(start=0,end=8,italic=True)]),
            dict(id="grid",kind="table",rows=[["Label","Value"],["Policy","Visible"]]),
            dict(id="picture",kind="image",image=PNG,receipt_id="r1"),
            dict(id="next",kind="page_break")]
        draft = dict(body,document=doc)
        file = render(draft)
        verify(file,draft)
        self.assertNotEqual(old,file)
        self.assertEqual(old,render(body))
        self.assertEqual(file,render(draft))
        with ZipFile(BytesIO(file)) as package:
            xml = ET.fromstring(package.read("word/document.xml"))
            text = "".join(xml.itertext())
            self.assertLess(text.index("Reviewer draft"),text.index("Executive Summary"))
            self.assertIn("Visible",text)
            self.assertTrue(xml.findall(".//"+W+"i"))
            self.assertTrue(xml.findall(".//"+W+"drawing"))
            self.assertTrue(any(p.startswith("word/media/") for p in package.namelist()))
            self.assertTrue(any(n.get(W+"type")=="page" for n in xml.findall(".//"+W+"br")))
