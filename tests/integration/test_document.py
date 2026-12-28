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
    def test_locked_subsets_use_original_ordinals_and_complete_evidence(self):
        body=sample()
        doc=legacy(self.snapshot)
        doc["sections"][1:1]=[
            dict(id="risk85",kind="risks",title="One risk",item_ids=["85"]),
            dict(id="chart85",kind="chart",title="One count",item_ids=["85"]),
            dict(id="host85",kind="inventory",title="One host",item_ids=["85"]),
            dict(id="proof85",kind="evidence",title="One source",item_ids=["85"]),
            dict(id="item85",kind="findings",title="One citation",item_ids=["85"]),
            dict(id="action85",kind="recommendations",title="No action",item_ids=["85"])]
        value=dict(body,document=doc)
        file=render(value)
        verify(file,value)
        with ZipFile(BytesIO(file)) as pkg:
            xml=ET.fromstring(pkg.read("word/document.xml"))
        all_text=" ".join(xml.itertext())
        selected=all_text.split("Executive Summary")[0]
        self.assertIn("F-085",selected)
        self.assertNotIn("F-001",selected)
        self.assertNotIn("Confirm the owner",selected)
        for field in ("Access policy 85","Finance workstation","E09-EV-003","line 85","medium","P2","100%"):
            self.assertIn(field,selected)
        self.assertIn("F-001",all_text)
        self.assertIn("Confirm the owner",all_text)
        self.assertIn("line 1",all_text)
        # Reject references outside the accepted evidence instead of falling back to the entire set.
        doc["sections"][1]["item_ids"]=["missing"]
        with self.assertRaises(ValueError):
            render(value)

    def test_template_and_page_style(self):
        from reviews.document import template
        brand=dict(company="Team",font="Arial",margin_mm=22,size=13,logo=PNG,page_numbers=True)
        model=dict(name="Office",style=brand,kinds=["cover","contents","summary","text","evidence"])
        template(model)
        for bad in (dict(client_logo=PNG),dict(header="Client A"),dict(body="Other customer"),dict(margin_mm=80)):
            with self.assertRaises(ValueError):
                template(dict(model,style=dict(brand,**bad)))
        for bad in (dict(name=" "),dict(kinds=["cover"]),dict(kinds=["summary","unknown"]),dict(text="private")):
            with self.assertRaises(ValueError):
                template(dict(model,**bad))
        doc=legacy(self.snapshot)
        doc["style"]=dict(brand,header="Title",footer="Private",watermark="DRAFT",client_logo=PNG)
        doc["sections"].insert(1,dict(id="index",kind="contents"))
        value=dict(sample(),document=doc)
        body=render(value)
        verify(body,value)
        with ZipFile(BytesIO(body)) as pkg:
            header=pkg.read("word/header1.xml")
            self.assertIn(b"Title",header)
            self.assertIn(b"DRAFT",header)
            self.assertIn(b"PAGE",pkg.read("word/footer1.xml"))
            xml=ET.fromstring(pkg.read("word/document.xml"))
            self.assertEqual(len(xml.findall(".//"+W+"drawing")),2)
            self.assertEqual(len([n for n in xml.findall(".//"+W+"br") if n.get(W+"type")=="page"]),2)
            self.assertIn("Contents","".join(xml.itertext()))
            self.assertEqual(xml.find(".//"+W+"pgMar").get(W+"left"),str(round(22*1440/25.4)))
            for part in pkg.namelist():
                if part.endswith((".rels",".xml")):
                    ET.fromstring(pkg.read(part))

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
