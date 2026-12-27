"""Ordered reviewer sections and local OOXML parts. The accepted appendix is always retained."""
from xml.etree import ElementTree as ET

from .document import boundaries, raster, validate
from .word import W, TYPES, heading, node, paragraph, references, table

REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
DRAW = "http://schemas.openxmlformats.org/drawingml/2006/"
WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
PARTS = "http://schemas.openxmlformats.org/package/2006/relationships"


def picture(body,uri,parts,links):
    fmt,width,height,data = raster(uri)
    number = len(links)+1
    name = f"media/image{number}.{fmt}"
    parts["word/"+name] = data
    links.append(f'<Relationship Id="rId{number}" Type="{REL}/image" Target="{name}"/>')
    scale = min(9525,4800000/width,5100000/height)
    x,y = int(width*scale),int(height*scale)
    drawing = node(node(node(body,"p"),"r"),"drawing")
    # Every interpolated value is generated internally. There are no external relationships.
    drawing.append(ET.fromstring(f'''<wp:inline xmlns:wp="{WP}" xmlns:a="{DRAW}main"
        xmlns:pic="{DRAW}picture" xmlns:r="{REL}">
      <wp:extent cx="{x}" cy="{y}"/><wp:docPr id="{number}" name="Image {number}"/>
      <a:graphic><a:graphicData uri="{DRAW}picture"><pic:pic>
        <pic:nvPicPr><pic:cNvPr id="{number}" name="Image {number}"/><pic:cNvPicPr/></pic:nvPicPr>
        <pic:blipFill><a:blip r:embed="rId{number}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
        <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{x}" cy="{y}"/></a:xfrm>
        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
      </pic:pic></a:graphicData></a:graphic>
    </wp:inline>'''))


def rich(body,section,text,rtl):
    marks = section.get("marks",[])
    offsets = boundaries(text)
    spans,last = [],0
    for mark in marks:
        start,end = offsets[mark["start"]],offsets[mark["end"]]
        if last<start:
            spans.append((last,start,section))
        spans.append((start,end,{**section,**mark}))
        last = end
    spans.append((last,len(text),section))
    pos = 0
    for index,line in enumerate(text.split("\n"),1):
        prefix = {"ordered":f"{index}. ","bullet":"• "}.get(section.get("list"),"")
        paragraph(body,prefix,rtl=rtl)
        target = body[-1]
        target.find(W+"pPr/"+W+"jc").set(W+"val",{
            "start":"right" if rtl else "left","end":"left" if rtl else "right","center":"center"
        }[section.get("align","start")])
        for start,end,style in spans:
            a,b = max(pos,start),min(pos+len(line),end)
            if a>=b:
                continue
            tmp = ET.Element("runs")
            paragraph(tmp,text[a:b],rtl=rtl,bold=style.get("bold",False))
            for run in tmp[0].findall(W+"r"):
                props = run.find(W+"rPr")
                if style.get("italic"):
                    node(props,"i")
                    node(props,"iCs")
                if style.get("underline"):
                    node(props,"u",val="single")
                target.append(run)
        pos += len(line)+1


def compose(body,data,starts,parts,rtl):
    doc = data["document"]
    labels,files = references(data)
    validate(doc,doc["snapshot_id"],set(labels),set(files),data["text"])
    stops = [*list(starts.values())[1:],len(body)]
    blocks = {key:body[start:stop] for (key,start),stop in zip(starts.items(),stops,strict=True)}
    body.clear()
    sections = doc["sections"]
    used,links = set(),[]
    for section in sections:
        kind = section["kind"]
        if section.get("title"):
            heading(body,section["title"],rtl=rtl)
        if kind=="summary":
            body.extend(blocks["summary"][:2])
            rich(body,section,data["text"],rtl)
            body.extend(blocks["scope"])
            used.update(("scope","summary"))
        elif kind in blocks and kind not in used:
            body.extend(blocks[kind])
            used.add(kind)
        elif kind=="text":
            rich(body,section,section.get("text",""),rtl)
        elif kind=="table":
            header,*rows = section["rows"]
            table(body,header,[9700//len(header)]*len(header),rows or [[""]*len(header)],rtl=rtl)
        elif kind=="image":
            picture(body,section["image"],parts,links)
            if section.get("receipt_id"):
                paragraph(body,files[section["receipt_id"]],rtl=rtl)
        elif kind=="page_break":
            node(node(node(body,"p"),"r"),"br",type="page")
    # Preserve the complete required sections even if the reviewer selects a shorter presentation.
    for kind,block in blocks.items():
        if kind not in used:
            body.extend(block)
    if links:
        parts["word/_rels/document.xml.rels"] = (f'<Relationships xmlns="{PARTS}">'+
                                                "".join(links)+"</Relationships>").encode()
        parts["[Content_Types].xml"] = TYPES.replace(b"</Types>",
            b'<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/></Types>')
