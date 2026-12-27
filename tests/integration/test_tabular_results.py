"""R07. Synthetic tables, no user files."""
from io import BytesIO
from pathlib import Path
import sys
import unittest
from zipfile import ZIP_DEFLATED, ZipFile

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from evidence.reader import parse
from evidence.vault import classify

OPTS = dict(tool="Local Review", index_rejected="true", address="host", name="title",
            severity="risk", identifier="id")
ROWS = [["host","id","title","risk"],["host.test","F01","مراجعة","high"]]
TABLE = "<table>"+"".join("<tr>"+"".join("<td>"+v+"</td>" for v in row)+"</tr>" for row in ROWS)+"</table>"
TEXT = "\n".join("|".join(row) for row in ROWS)
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def workbook(extra="", other=None):
    """Small workbook with a non-contiguous row and an explicit relationship."""
    buf=BytesIO()
    sheet='<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    for i,row in zip((1,7),ROWS):
        sheet+=f'<row r="{i}">'
        for col,v in zip("ABCD",row):
            sheet+=f'<c r="{col}{i}" t="inlineStr"><is><t>{v}</t></is></c>'
        sheet+="</row>"
    with ZipFile(buf,"w",compression=ZIP_DEFLATED) as book:
        book.writestr("[Content_Types].xml",'<Types><Override PartName="/xl/workbook.xml" ContentType="'+MIME+'.main+xml"/></Types>')
        book.writestr("xl/workbook.xml",'<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Office" sheetId="1" r:id="rId1"/></sheets></workbook>')
        book.writestr("xl/_rels/workbook.xml.rels",'<Relationships><Relationship Id="rId1" Target="worksheets/sheet2.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>')
        book.writestr("xl/worksheets/sheet2.xml",sheet+extra+"</sheetData></worksheet>")
        if other:
            book.writestr(*other)
    return buf.getvalue()


class Tabular(unittest.TestCase):
    def test_downloadable_workbook(self):
        blob=(Path(__file__).resolve().parents[2]/"packages/reader-example.xlsx").read_bytes()
        result=parse("mapped_xlsx",blob,dict(OPTS,sheet="1"))
        self.assertEqual(result["rows"][0]["fields"]["name"],"Review configuration")

    def test_user_cannot_choose_an_unbounded_table_or_sheet(self):
        for key,fmt,data in [("sheet","xlsx",workbook()),("table","html",TABLE.encode())]:
            for bad in ["0","-1","17","1.2",None]:
                self.assertEqual(parse("mapped_"+fmt,data,dict(OPTS,**{key:bad}))["state"],"failed")

    def test_positions(self):
        for ext,blob,opts,media,where in [
            ("txt",TEXT.encode("utf-8-sig"),dict(separator="pipe"),"text/plain","line 2 / title"),
            ("html",(TABLE+TABLE).encode(),dict(table="2"),"text/html","table 2 row 2 / title"),
            ("xlsx",workbook(),dict(sheet="1"),MIME,"sheet 1 / C7 / title")]:
            with self.subTest(ext=ext):
                self.assertEqual(classify("example."+ext,blob),media)
                result=parse("mapped_"+ext,blob,dict(OPTS,**opts))
                row,=result["rows"]
                self.assertEqual(row["fields"]["name"],"مراجعة")
                self.assertEqual(row["paths"]["name"],where)

    def test_reject_active_and_ambiguous_tables(self):
        for bad in ["<script>test</script>","<img src='https://example.test'>",
                    "<a href='#'>test</a>","<style></style>","<table onclick='test'></table>"]:
            with self.assertRaises(ValueError):
                classify("input.html",(TABLE+bad).encode())
        for ext,raw,opts in [
            ("txt",TEXT+"\nmissing|data",dict(separator="pipe")),
            ("txt",TEXT,dict(separator="custom")),
            ("html",TABLE,dict(table="2")),
            ("html",TABLE.replace("host</td>","title</td>"),dict(table="1"))]:
            result=parse("mapped_"+ext,raw.encode(),dict(OPTS,**opts))
            self.assertEqual(result["state"],"failed")
            self.assertFalse(result["rows"])

    def test_workbook_rejection(self):
        for blob in [b"broken",workbook("<f>1+2</f>"),workbook(other=("xl/vbaProject.bin","bad")),
                     workbook(other=("xl/extra.xml"," "*2_000_000)),workbook(other=("../x.xml","x")),
                     workbook(other=("_rels/.rels",'<Relationships><Relationship TargetMode="External" Target="https://example.test"/></Relationships>'))]:
            result=parse("mapped_xlsx",blob,dict(OPTS,sheet="1"))
            self.assertEqual(result["state"],"failed")
            self.assertEqual(result["rows"],[])

    def test_reject_oversized_directory_before_inflation(self):
        blob=workbook(other=("xl/extra.xml"," "*2_000_000))
        with self.assertRaises(ValueError):
            classify("book.xlsx",blob)
