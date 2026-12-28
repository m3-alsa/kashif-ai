"""A draft is an ordered presentation over one immutable accepted snapshot."""
import base64
import re
import struct
import zlib
from uuid import UUID

LEGACY = ("cover","summary","inventory","findings","recommendations","evidence")
KINDS = (*LEGACY,"contents","page_break","text","image","table","risks","chart")
FONTS = ("Arial","Calibri","Tahoma","Times New Roman")
SLUG = re.compile(r"[A-Za-z0-9_-]{1,64}")
FLAGS = {"bold","italic","underline"}
BRANDING = {"font","size","margin_mm","page_numbers","company","logo"}


def legacy(snapshot_id):
    """Read-time projection only. Never upgrade a stored edition or a queued job on read."""
    return dict(schema=1,snapshot_id=str(snapshot_id),
                sections=[dict(id=kind,kind=kind) for kind in LEGACY])


def check(value):
    if not value:
        raise ValueError("Invalid report document")


def clean(value,limit):
    check(type(value) is str and len(value)<=limit)
    check(all(c in "\n\t\r" or ord(c)>=32 and not 0xd800<=ord(c)<=0xdfff
              and c not in "\ufffe\uffff" for c in value))


def raster(uri):
    """Bound image dimensions before embedding. Never resolve a URL or execute active formats."""
    clean(uri,44000)
    head,_,encoded = uri.partition(",")
    check(head in ("data:image/png;base64","data:image/jpeg;base64"))
    data = base64.b64decode(encoded,validate=True)
    check(32<=len(data)<=32768)
    if head=="data:image/png;base64":
        check(data[:8]==b"\x89PNG\r\n\x1a\n" and data[8:16]==b"\x00\x00\x00\rIHDR")
        width,height = struct.unpack(">II",data[16:24])
        pos,has_data = 8,False
        while pos<len(data):
            check(pos+12<=len(data))
            size = int.from_bytes(data[pos:pos+4],"big")
            end = pos+8+size
            check(end+4<=len(data) and zlib.crc32(data[pos+4:end])==int.from_bytes(data[end:end+4],"big"))
            kind = data[pos+4:pos+8]
            check((kind!=b"IHDR" or pos==8) and (kind!=b"IEND" or size==0 and end+4==len(data)))
            has_data |= kind==b"IDAT" and size>0
            pos = end+4
        check(kind==b"IEND" and has_data)
        fmt = "png"
    else:
        check(data[:2]==b"\xff\xd8" and data[-2:]==b"\xff\xd9")
        pos,width,height = 2,0,0
        while pos+4<=len(data):
            check(data[pos]==255)
            marker = data[pos+1]
            size = int.from_bytes(data[pos+2:pos+4],"big")
            check(size>=2 and pos+2+size<=len(data))
            if marker in (192,193,194):
                check(size>=8 and not width)
                height,width = struct.unpack(">HH",data[pos+5:pos+9])
            if marker==218:
                break
            pos += size+2
        check(marker==218)
        fmt = "jpeg"
    check(1<=width<=2048 and 1<=height<=2048)
    return fmt,width,height,data


def style(value, *, template=False):
    allowed = BRANDING if template else BRANDING|{"header","footer","watermark","client_logo","template_id","template_version"}
    check(isinstance(value,dict) and value.keys()<=allowed)
    check(value.get("font","Arial") in FONTS and type(value.get("page_numbers",True)) is bool)
    for key,low,high in (("margin_mm",10,35),("size",9,18)):
        if key in value:
            check(type(value[key]) is int and low<=value[key]<=high)
    for key in ("company","header","footer","watermark"):
        clean(value.get(key,""),120)
    for key in ("logo","client_logo"):
        if value.get(key,"")!="":
            raster(value[key])
    check(("template_id" in value)==("template_version" in value))
    if "template_id" in value:
        key = value["template_id"]
        check(type(key) is str and str(UUID(key))==key and type(value["template_version"]) is int and value["template_version"]>0)


def template(data):
    """Only organization branding and an empty outline may cross engagement boundaries."""
    check(isinstance(data,dict) and data.keys()=={"name","style","kinds"})
    name,kinds = data["name"],data["kinds"]
    clean(name,80)
    check(name and name.isprintable() and name==name.strip() and len(name.casefold())<=160)
    style(data["style"],template=True)
    check(isinstance(kinds,list) and 1<=len(kinds)<=64 and all(k in KINDS for k in kinds))
    check(kinds.count("summary")==1 and kinds.count("cover")<=1 and kinds.count("contents")<=1)


def boundaries(text):
    """The browser indexes selection ranges by UTF-16 units, Python by Unicode code points."""
    result = {0:0}
    pos = 0
    for i,c in enumerate(text,1):
        pos += 2 if ord(c)>65535 else 1
        result[pos] = i
    return result


def validate(doc,snapshot_id,item_ids,receipt_ids,summary):
    check(isinstance(doc,dict) and {"schema","snapshot_id","sections"}<=doc.keys()<=
          {"schema","snapshot_id","sections","style"})
    check(type(doc["schema"]) is int and doc["schema"]==1 and doc["snapshot_id"]==str(snapshot_id))
    style(doc.get("style",{}))
    sections = doc["sections"]
    check(type(sections) is list and 1<=len(sections)<=64)
    ids,kinds = set(),[]
    for section in sections:
        check(isinstance(section,dict) and {"id","kind"}<=section.keys())
        key,kind = section["id"],section["kind"]
        check(type(key) is str and SLUG.fullmatch(key) and key not in ids and kind in KINDS)
        ids.add(key)
        kinds.append(kind)
        allowed = {"id","kind"}
        if kind!="page_break":
            allowed.add("title")
            clean(section.get("title",""),160)
        if kind in ("summary","text"):
            if kind=="text":
                allowed.add("text")
                clean(section.get("text",""),16000)
            allowed.update(FLAGS|{"align","marks","list"})
            check(section.get("align","start") in ("start","center","end"))
            check(section.get("list","none") in ("ordered","bullet","none"))
            check(all(type(section[k]) is bool for k in FLAGS & section.keys()))
            marks = section.get("marks",[])
            check(type(marks) is list and len(marks)<=100)
            if marks:
                valid = boundaries(summary if kind=="summary" else section.get("text",""))
                last = 0
                for mark in marks:
                    check(isinstance(mark,dict) and {"start","end"}<mark.keys()<=FLAGS|{"start","end"})
                    check(all(type(mark[k]) is bool for k in FLAGS & mark.keys()))
                    start,end = mark["start"],mark["end"]
                    check(type(start) is int and type(end) is int and last<=start<end and start in valid and end in valid)
                    last = end
        if kind=="table":
            allowed.add("rows")
            rows = section.get("rows")
            check(type(rows) is list and 1<=len(rows)<=50)
            for row in rows:
                check(type(row) is list and 1<=len(row)<=10 and len(row)==len(rows[0]))
                for cell in row:
                    clean(cell,500)
        if kind=="image":
            allowed.update({"image","receipt_id"})
            raster(section.get("image"))
            if "receipt_id" in section:
                check(type(section["receipt_id"]) is str and section["receipt_id"] in receipt_ids)
        if kind in ("findings","risks","chart","recommendations","evidence","inventory"):
            allowed.add("item_ids")
            if "item_ids" in section:
                refs = section["item_ids"]
                check(type(refs) is list and 1<=len(refs)<=500 and all(type(i) is str and i in item_ids for i in refs)
                      and len(set(refs))==len(refs))
        check(section.keys()<=allowed)
    check(kinds.count("summary")==1 and kinds.count("cover")<=1 and kinds.count("contents")<=1)
    return doc
