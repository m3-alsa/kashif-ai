"""Deterministic local spreadsheets. Only inline strings, with no macros, formulas or links."""
import csv
from io import BytesIO, StringIO
import re
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HEADINGS = {"id":"ID","priority":"Priority","title":"Finding","asset_name":"Asset","source":"Source",
            "severity":"Severity","verdict":"Status","last_seen":"Last seen"}
TYPES = {"csv":"text/csv; charset=utf-8","xlsx":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}
NS = "http://schemas.openxmlformats.org/"
SHEET = NS+"spreadsheetml/2006/main"
REL = NS+"officeDocument/2006/relationships"


def cell(value):
    text = str(value) if value is not None else ""
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]","",text)
    if len(text)>32767:
        raise ValueError("Oversized cell")
    if re.match(r"^[\s\ufeff]*[=+\-@＝＋－＠]",text):
        text = "'"+text
    return text


def data(columns,rows):
    yield [HEADINGS[key] for key in columns]
    for row in rows:
        yield [cell("P"+str(row[key]) if key=="priority" and row.get(key) else row.get(key)) for key in columns]


def links(kind,path):
    return (f'<Relationships xmlns="{NS}package/2006/relationships">'
            f'<Relationship Id="rId1" Type="{REL}/{kind}" Target="{path}"/></Relationships>')


def make_file(fmt,columns,rows):
    if (not isinstance(columns,list) or not columns or len(columns)>len(HEADINGS)
            or not all(isinstance(k,str) and k in HEADINGS for k in columns)
            or len(set(columns))!=len(columns) or fmt not in TYPES):
        raise ValueError("Unknown export")
    if fmt=="csv":
        out = StringIO(newline="")
        csv.writer(out,quoting=csv.QUOTE_ALL).writerows(data(columns,rows))
        return out.getvalue().encode("utf-8-sig")
    stream = BytesIO()
    def entry(path):
        info = ZipInfo(path,date_time=(1980,1,1,0,0,0))
        info.compress_type = ZIP_DEFLATED
        return info
    with ZipFile(stream,"w") as book:
        book.writestr(entry("[Content_Types].xml"),
            f'<Types xmlns="{NS}package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            f'<Override PartName="/xl/workbook.xml" ContentType="{TYPES["xlsx"]}.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
        book.writestr(entry("_rels/.rels"),links("officeDocument","xl/workbook.xml"))
        book.writestr(entry("xl/workbook.xml"),f'<workbook xmlns="{SHEET}" xmlns:r="{REL}">'
                      '<sheets><sheet name="Findings" sheetId="1" r:id="rId1"/></sheets></workbook>')
        book.writestr(entry("xl/_rels/workbook.xml.rels"),links("worksheet","worksheets/sheet1.xml"))
        with book.open(entry("xl/worksheets/sheet1.xml"),"w") as part:
            part.write((f'<worksheet xmlns="{SHEET}"><sheetViews><sheetView workbookViewId="0">'
                        '<pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews>'
                        f'<cols><col min="1" max="{len(columns)}" width="30" customWidth="1"/></cols><sheetData>').encode())
            for n,values in enumerate(data(columns,rows),1):
                line = "".join(f'<c r="{chr(65+i)}{n}" t="inlineStr"><is><t xml:space="preserve">{escape(value)}</t></is></c>'
                               for i,value in enumerate(values))
                part.write(f'<row r="{n}">{line}</row>'.encode("utf8"))
            part.write(f'</sheetData><autoFilter ref="A1:{chr(64+len(columns))}{n}"/></worksheet>'.encode())
    return stream.getvalue()
