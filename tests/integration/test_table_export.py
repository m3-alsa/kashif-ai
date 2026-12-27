"""Offline document checks for selectable finding exports."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET
import csv
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from findings.export_files import make_file


class Export(unittest.TestCase):
    def test_protects_values_and_omits_unrequested_fields(self):
        rows=[dict(id="omit",title='  =SUM(1,2)',priority=2,asset_name='أصل "أ"',severity="high",source="hidden")]
        columns=["asset_name","title","priority"]
        for prefix in ["=","+","-","@"]:
            rows.append(dict(rows[0],title=" \t"+prefix+"1"))
        encoded=make_file("csv",columns,rows)
        cells=list(csv.reader(encoded.decode("utf-8-sig").splitlines()))
        self.assertEqual(cells[0],["Asset","Finding","Priority"])
        self.assertEqual(cells[1],['أصل "أ"',"'  =SUM(1,2)","P2"])
        self.assertTrue(all(row[1].startswith("'") for row in cells[1:]))
        self.assertNotIn(b"hidden",encoded)
        book=make_file("xlsx",columns,rows)
        self.assertEqual(book,make_file("xlsx",columns,rows))
        with ZipFile(BytesIO(book)) as archive:
            for name in archive.namelist():
                xml=archive.read(name)
                self.assertNotIn(b"hidden",xml)
                self.assertNotIn(b'TargetMode="External"',xml)
                ET.fromstring(xml)
            sheet=ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
            self.assertFalse(sheet.findall(".//{*}f"))
            self.assertEqual(len(sheet.findall(".//{*}row")),len(cells))
            self.assertEqual([n.text for n in sheet.findall(".//{*}t")],[c for row in cells for c in row])
        for bad in [["title","title"],["private"],[]]:
            with self.assertRaises(ValueError):
                make_file("csv",bad,rows)
