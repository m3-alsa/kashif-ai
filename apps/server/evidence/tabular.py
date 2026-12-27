"""Small, inert tables. No extraction to disk, HTML rendering, link resolution or formulas."""
import csv
from html.parser import HTMLParser
from io import BytesIO, StringIO
import re
from struct import unpack_from
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile, ZIP_DEFLATED, ZIP_STORED
import zlib

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MEDIA = {"mapped_txt":"text/plain","mapped_html":"text/html","mapped_xlsx":XLSX}
SEPARATORS = {"pipe":"|","tab":"\t","comma":",","semicolon":";"}
SELECTORS = {"mapped_html":"table","mapped_xlsx":"sheet","mapped_txt":"separator"}
MAX_ROWS = 5001
MAX_CELLS = 80000


def require(ok):
    if not ok:
        raise ValueError("Invalid table")


class Tables(HTMLParser):
    """Allow only structural markup. Require explicit closing tags and one cell per column."""
    parents = {"html":{""}, "head":{"html"}, "title":{"head"}, "body":{"html"},
               "table":{"","body"}, "thead":{"table"}, "tbody":{"table"}, "caption":{"table"},
               "tr":{"table","thead","tbody"}, "th":{"tr"}, "td":{"tr"}}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables, self.stack, self.cells = [], [""], 0

    def handle_decl(self, decl):
        require(decl.casefold()=="doctype html")

    def handle_pi(self,data):
        require(False)

    def unknown_decl(self,data):
        require(False)

    def handle_starttag(self,tag,attrs):
        require(self.stack[-1] in self.parents.get(tag,()))
        require(all(key in ("dir","lang","class","id","scope","border") for key,_ in attrs))
        self.stack.append(tag)
        if tag=="table":
            require(len(self.tables)<16)
            self.tables.append([])
        if tag=="tr":
            require(len(self.tables[-1])<MAX_ROWS)
            self.tables[-1].append([])
        if tag in ("td","th"):
            self.cells += 1
            require(self.cells<=MAX_CELLS and len(self.tables[-1][-1])<256)
            self.tables[-1][-1].append("")

    def handle_data(self,data):
        if self.stack[-1] in ("td","th"):
            self.tables[-1][-1][-1] += data
        else:
            require(self.stack[-1] in ("caption","title") or not data.strip())

    def handle_endtag(self,tag):
        require(len(self.stack)>1 and self.stack.pop()==tag)


def html_tables(content):
    parser = Tables()
    try:
        parser.feed(content)
        parser.close()
    except AssertionError:
        raise ValueError from None
    require(parser.tables and parser.stack==[""])
    return parser.tables


def entries(book):
    """Verify the central directory before inflating anything. Never accept other embedded files."""
    files = book.infolist()
    require(1<=len(files)<=128 and sum(f.file_size for f in files)<=12*1024*1024)
    names = set()
    for f in files:
        name = f.filename
        require(f.compress_type in (ZIP_DEFLATED,ZIP_STORED) and not f.flag_bits&1)
        require(f.file_size<=8*1024*1024 and f.file_size<=max(65536,100*f.compress_size))
        require(name.casefold() not in names and len(name)<=180 and
                not name.startswith("/") and "\\" not in name and ".." not in name and ":" not in name)
        names.add(name.casefold())
        if f.is_dir():
            continue
        require(name.endswith((".xml",".rels")) and not any(part in name.casefold()
                for part in ("externallink","activex","vba","embedding","macrosheet","connection")))
    require({"[content_types].xml","xl/workbook.xml","xl/_rels/workbook.xml.rels"}<=names)
    return files


def inspect_book(data):
    require(data.startswith(b"PK\x03\x04"))
    # Bound metadata before ZipFile builds one Python object per directory entry.
    end = len(data)-22
    require(end>=0 and data[end:end+4]==b"PK\x05\x06")
    disk,base,local_count,total,size,offset,comment = unpack_from("<4H2IH",data,end+4)
    require(disk==base==comment==0 and 1<=total==local_count<=128 and
            size<=128*1024 and offset+size==end)
    try:
        with ZipFile(BytesIO(data)) as book:
            entries(book)
    except (BadZipFile, OSError, OverflowError, NotImplementedError):
        raise ValueError from None


def local(tag):
    return tag.rsplit("}",1)[-1]


def xml_part(data):
    text = data.decode("utf-8-sig")
    require("<!" not in text and "\0" not in text)
    stream = ET.iterparse(StringIO(text),events=("start","end","pi"))
    depth = count = 0
    for event,node in stream:
        require(event!="pi")
        if event=="end":
            depth -= 1
            continue
        depth += 1
        count += 1
        require(depth<=24 and count<=180000)
        node.tag = local(node.tag)
        require(node.tag not in ("f","formula","formula1","formula2","hyperlink","externalReference","oleObject"))
        require(node.get("TargetMode","Internal")=="Internal")
        if node.tag=="Relationship":
            require(not re.search(r"[:\\]|^//",node.get("Target","")))
        require("macroenabled" not in node.get("ContentType","").casefold())
    return stream.root


def cells(root,strings,index):
    last = count = 0
    rows = root.findall("./sheetData/row")
    require(1<=len(rows)<=MAX_ROWS)
    for row in rows:
        number = int(row.get("r","0"))
        require(last<number<=1048576)
        last = number
        values, letters = [], []
        for cell in row.findall("c"):
            count += 1
            ref = re.fullmatch(r"([A-Z]{1,2})([1-9][0-9]{0,6})",cell.get("r",""))
            require(count<=MAX_CELLS and ref and int(ref[2])==number)
            col = 0
            for char in ref[1]:
                col = 26*col+ord(char)-64
            require(len(values)<col<=256)
            kind = cell.get("t","n")
            raw = cell.findtext("v","")
            if kind=="s":
                require(raw.isdecimal() and 0<=int(raw)<len(strings))
                raw = strings[int(raw)]
            elif kind=="inlineStr":
                raw = "".join(node.text or "" for node in cell.iter("t"))
            else:
                require(kind in ("str","n","b","d"))
            values.extend([""]*(col-len(values)-1))
            letters.extend([""]*(col-len(letters)-1))
            values.append(raw)
            letters.append(ref[1]+str(number))
        if values:
            yield f"sheet {index} row {number}",values,letters


def excel(data,index):
    inspect_book(data)
    try:
        with ZipFile(BytesIO(data)) as book:
            anchors = {}
            for entry in entries(book):
                if entry.is_dir():
                    continue
                node = xml_part(book.read(entry))
                if entry.filename in ("[Content_Types].xml","xl/workbook.xml","xl/_rels/workbook.xml.rels"):
                    anchors[entry.filename] = node
            require(any(n.get("ContentType")==XLSX+".main+xml" and n.get("PartName")=="/xl/workbook.xml"
                        for n in anchors["[Content_Types].xml"]))
            sheets = anchors["xl/workbook.xml"].findall("./sheets/sheet")
            require(1<=index<=len(sheets)<=16)
            relation = sheets[index-1].get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
            links = [r.get("Target","") for r in anchors["xl/_rels/workbook.xml.rels"]
                     if r.get("Id")==relation and r.get("Type","").endswith("/worksheet")]
            require(relation and len(links)==1)
            target = links[0].removeprefix("/xl/")
            require(re.fullmatch(r"worksheets/sheet[0-9]+\.xml",target))
            strings = []
            if "xl/sharedStrings.xml" in book.namelist():
                shared = xml_part(book.read("xl/sharedStrings.xml"))
                strings = ["".join(t.text or "" for t in item.iter("t")) for item in shared.findall("si")]
            yield from cells(xml_part(book.read("xl/"+target)),strings,index)
    except (KeyError,BadZipFile,ET.ParseError,LookupError,zlib.error,OverflowError,OSError,EOFError):
        raise ValueError from None


def table_rows(source,content,options):
    if source=="mapped_xlsx":
        yield from excel(content,int(options["sheet"]))
    elif source=="mapped_html":
        tables = html_tables(content)
        index = int(options["table"])
        require(1<=index<=len(tables))
        for pos,values in enumerate(tables[index-1],1):
            yield f"table {index} row {pos}",values,None
    else:
        for pos,line in enumerate(StringIO(content),1):
            if line.strip():
                require(len(line)<=65536)
                values = next(csv.reader([line],delimiter=SEPARATORS[options["separator"]],strict=True))
                yield f"line {pos}",values,None
