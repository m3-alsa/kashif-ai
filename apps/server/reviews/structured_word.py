"""Ordered reviewer sections and local OOXML parts. The accepted appendix is always retained."""
from xml.etree import ElementTree as ET

from .document import boundaries, raster, validate
from .frozen_sections import present
from .word import W, TYPES, SECTIONS, AR_SECTIONS, heading, node, paragraph, references, table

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


def format_page(body,style):
    """Use the same A4 printable width in every table, including the mandatory evidence annex."""
    if "font" in style:
        for fonts in body.iter(W+"rFonts"):
            for attr in ("ascii","hAnsi","cs"):
                fonts.set(W+attr,style["font"])
    if "size" in style:
        for tag in ("sz","szCs"):
            for size in body.iter(W+tag):
                initial = int(size.get(W+"val"))
                size.set(W+"val",str(max(8,round(initial*style["size"]/11))))
    if "margin_mm" in style:
        width = 11906-2*round(style["margin_mm"]*1440/25.4)
        for grid in body.iter(W+"tbl"):
            table_width = grid.find(W+"tblPr/"+W+"tblW")
            factor = width/int(table_width.get(W+"w"))
            for tag in ("tblW","tcW","gridCol"):
                for item in grid.iter(W+tag):
                    item.set(W+"w",str(round(int(item.get(W+"w"))*factor)))


def stationary(style,rtl,section,parts,links,types):
    for key,tag in (("header","hdr"),("footer","ftr")):
        header = key=="header"
        if not (style.get(key) or style.get("watermark" if header else "page_numbers")):
            continue
        part = ET.Element(W+tag)
        paragraph(part,style.get(key,""),rtl=rtl,size=18,color="516276",after=0)
        line = part[0]
        if header and style.get("watermark"):
            # Static WordArt in a header, centered behind the text on every page.
            vml = "{urn:schemas-microsoft-com:vml}"
            shape = ET.SubElement(node(node(line,"r"),"pict"),vml+"shape",{
                "id":"KashifWatermark","fillcolor":"#E0E6EC","stroked":"f","coordsize":"21600,21600",
                "path":"m0,10800l21600,10800e","style":"position:absolute;width:360pt;height:75pt;rotation:315;"
                "z-index:-251654144;mso-position-horizontal:center;mso-position-horizontal-relative:page;"
                "mso-position-vertical:center;mso-position-vertical-relative:page"})
            ET.SubElement(shape,vml+"path",textpathok="t")
            ET.SubElement(shape,vml+"textpath",{"on":"t","fitshape":"t","style":"font-family:Arial",
                                                  "string":style["watermark"]})
        if not header and style.get("page_numbers"):
            for field,separator in (("PAGE","     "),("NUMPAGES"," / ")):
                node(node(line,"r"),"t").text=separator
                node(node(node(line,"fldSimple",instr=field),"r"),"t").text="1"
        format_page(part,style)
        parts[f"word/{key}1.xml"] = ET.tostring(part,encoding="utf-8",xml_declaration=True)
        rid = f"rId{len(links)+1}"
        ref = node(section,key+"Reference",type="default")
        ref.set("{"+REL+"}id",rid)
        links.append(f'<Relationship Id="{rid}" Type="{REL}/{key}" Target="{key}1.xml"/>')
        types.append(f'<Override PartName="/word/{key}1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{key}+xml"/>')


def section_label(section,rtl):
    fixed = dict(zip(("summary","scope","inventory","findings","recommendations","evidence"),
                     AR_SECTIONS if rtl else SECTIONS,strict=True))
    fixed.update(risks="المخاطر" if rtl else "Risks",chart="توزيع الخطورة" if rtl else "Severity distribution")
    return section.get("title") or fixed.get(section["kind"],"")


def compose(body,data,starts,parts,rtl):
    doc = data["document"]
    labels,files = references(data)
    validate(doc,doc["snapshot_id"],set(labels),set(files),data["text"])
    stops = [*list(starts.values())[1:],len(body)]
    blocks = {key:body[start:stop] for (key,start),stop in zip(starts.items(),stops,strict=True)}
    body.clear()
    sections = doc["sections"]
    style = doc.get("style",{})
    used,links = set(),[]
    for idx,section in enumerate(sections,1):
        kind = section["kind"]
        if idx>1 and kind!="page_break" and sections[idx-2]["kind"] in ("cover","contents"):
            node(node(node(body,"p"),"r"),"br",type="page")
        if kind=="cover":
            for logo in ("logo","client_logo"):
                if style.get(logo):
                    picture(body,style[logo],parts,links)
            if style.get("company"):
                paragraph(body,style["company"],rtl=rtl,bold=True,size=28)
        if kind not in ("cover","contents","page_break") and section_label(section,rtl):
            node(body,"bookmarkStart",id=idx,name=f"sec{idx}")
            node(body,"bookmarkEnd",id=idx)
        if section.get("title"):
            heading(body,section["title"],rtl=rtl)
        if kind=="summary":
            body.extend(blocks["summary"][:2])
            rich(body,section,data["text"],rtl)
            body.extend(blocks["scope"])
            used.update(("scope","summary"))
        elif kind=="contents":
            if not section.get("title"):
                heading(body,"الفهرس" if rtl else "Contents",rtl=rtl)
            for n,target in enumerate(sections,1):
                label=section_label(target,rtl)
                if target["kind"] in ("cover","page_break","contents") or not label:
                    continue
                paragraph(body,label,rtl=rtl,color="076A73")
                line=body[-1]
                link=node(line,"hyperlink",anchor=f"sec{n}")
                for run in line.findall(W+"r"):
                    line.remove(run)
                    link.append(run)
                node(node(line,"r"),"tab")
                node(node(node(line,"fldSimple",instr=f"PAGEREF sec{n}"),"r"),"t").text="–"
        elif kind in ("risks","chart") or "item_ids" in section or kind in used:
            if not section.get("title"):
                heading(body,section_label(section,rtl),rtl=rtl)
            present(body,section,data,labels,files,rtl)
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
    format_page(body,style)
    page = node(body,"sectPr")
    types = []
    if links:
        types += ['<Default Extension="png" ContentType="image/png"/>','<Default Extension="jpeg" ContentType="image/jpeg"/>']
    stationary(style,rtl,page,parts,links,types)
    if links:
        parts["word/_rels/document.xml.rels"] = (f'<Relationships xmlns="{PARTS}">'+
                                                "".join(links)+"</Relationships>").encode()
        parts["[Content_Types].xml"] = TYPES.replace(b"</Types>",("".join(types)+"</Types>").encode())
    return page
