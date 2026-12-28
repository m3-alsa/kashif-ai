"""Create deterministic, self-contained OOXML. Evidence is always plain text."""
from functools import partial
from io import BytesIO
import re
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile, ZipInfo, ZIP_DEFLATED

from .inventory_labels import asset_names

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
ET.register_namespace("w", W[1:-1])
RELEASE = "assessment-en-2"
SECTIONS = ("Executive Summary", "Scope and Coverage", "Assets and Services",
            "Findings", "Recommendations", "Evidence Index")
AR_RELEASE = "assessment-ar-1"
AR_SECTIONS = ("الملخص التنفيذي", "النطاق والتغطية", "الأصول والخدمات",
               "النتائج", "التوصيات", "فهرس الأدلة")
# Translate controlled labels only. Evidence, identifiers and authored text stay verbatim.
AR_LABELS = {
    "Included":"المشمول", "Excluded":"المستثنى", "Coverage gaps":"فجوات التغطية",
    "None":"لا يوجد", "None recorded":"لم يُسجّل شيء", "Partial reading":"قراءة جزئية",
    "No reason recorded":"لم يُسجّل سبب", "Not established":"غير محدد", "Not specified":"غير محدد",
    "Coverage":"التغطية", "Details":"التفاصيل", "Asset":"الأصل", "Reported services":"الخدمات المرصودة",
    "From":"من", "Relationship":"العلاقة", "To":"إلى", "Confirmed":"النتائج المؤكدة",
    "Other assessments":"تقييمات أخرى", "Item":"البند", "Finding and asset":"النتيجة والأصل",
    "Verdict and risk":"الحكم والمخاطر", "Evidence":"الدليل", "Recommended action":"الإجراء الموصى به",
    "Observed":"وقت المشاهدة", "File and SHA-256":"الملف وبصمة SHA-256", "Time unknown":"وقت غير معروف",
    "Source locations":"مواضع المصدر", "Source locations (continued)":"مواضع المصدر (تابع)",
    "pending":"قيد الانتظار", "inconclusive":"غير حاسمة", "confirmed":"مؤكدة", "potential":"محتملة", "rejected":"مرفوضة", "false_positive":"إنذار كاذب",
    "critical":"حرجة", "high":"مرتفعة", "medium":"متوسطة", "low":"منخفضة", "info":"معلوماتية",
    "informational":"معلوماتية", "unknown":"غير معروفة", "Unranked":"دون أولوية",
    "failed":"فشلت", "cancelled":"أُلغيت", "partial":"جزئية", "completed":"مكتملة",
    "done":"مكتملة", "complete":"مكتملة", "succeeded":"نجحت", "skipped":"تم تخطيها",
}
LIMIT = 16 * 1024 * 1024
TYPES = b'''<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>'''
LINKS = b'''<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>'''
PARTS = {"[Content_Types].xml": TYPES, "_rels/.rels": LINKS}
ARABIC = re.compile(r"([\u0600-\u06ff\u0750-\u077f]+(?:[ \t]+[\u0600-\u06ff\u0750-\u077f]+)*)")


def node(parent, tag, **attrs):
    return ET.SubElement(parent, W+tag, {W+k:str(v) for k,v in attrs.items()})


def paragraph(parent, value, *, rtl=False, size=21, bold=False, color="203951", after=100, keep=False):
    """Keep mixed references in LTR order. Mark Arabic runs without reversing their text."""
    p = node(parent,"p")
    props = node(p,"pPr")
    if keep:
        node(props,"keepNext")
    node(props,"bidi",val=int(rtl))
    node(props,"spacing",after=after)
    node(props,"jc",val="right" if rtl else "left")
    for i, piece in enumerate(ARABIC.split(str(value))):
        if not piece:
            continue
        run = node(p,"r")
        style = node(run,"rPr")
        node(style,"rFonts",ascii="Calibri",hAnsi="Calibri",cs="Arial")
        if bold:
            node(style,"b")
            node(style,"bCs")
        node(style,"color",val=color)
        node(style,"sz",val=size)
        node(style,"szCs",val=size)
        if i%2:
            node(style,"rtl")
        for j,line in enumerate(piece.split("\n")):
            if j:
                node(run,"br")
            t = node(run,"t")
            t.set("{http://www.w3.org/XML/1998/namespace}space","preserve")
            t.text = line


def heading(body, title, *, rtl=False):
    paragraph(body,title,rtl=rtl,size=29,bold=True,color="076A73",keep=True,after=130)


def table(body, headers, widths, rows, *, rtl=False):
    """A fixed A4 grid with repeating headings. Long rows can flow across pages."""
    if not rows:
        paragraph(body,"لا توجد سجلات." if rtl else "None recorded.",rtl=rtl,color="4A657A")
        return
    tbl = node(body,"tbl")
    props = node(tbl,"tblPr")
    node(props,"bidiVisual",val=int(rtl))
    if rtl:
        headers = [AR_LABELS.get(key,key) for key in headers]
    node(props,"tblW",w=sum(widths),type="dxa")
    node(props,"tblLayout",type="fixed")
    margins = node(props,"tblCellMar")
    for side in ("top","left","bottom","right"):
        node(margins,side,w=78,type="dxa")
    grid = node(tbl,"tblGrid")
    for width in widths:
        node(grid,"gridCol",w=width)
    for index, cells in enumerate([headers,*rows]):
        tr = node(tbl,"tr")
        rules = node(tr,"trPr")
        if all(len(str(c))<500 and str(c).count("\n")<8 for c in cells):
            node(rules,"cantSplit")
        if not index:
            node(rules,"tblHeader")
        for width, value in zip(widths,cells,strict=True):
            cell = node(tr,"tc")
            props = node(cell,"tcPr")
            node(props,"tcW",w=width,type="dxa")
            node(props,"shd",val="clear",fill="153755" if not index else "EDF4F9" if index%2 else "F8FAFC")
            paragraph(cell,value,rtl=rtl and (not index or bool(ARABIC.search(str(value)))),size=19,bold=not index,color="FFFFFF" if not index else "183853",after=32)
    paragraph(body,"",size=8,after=50)


def evidence_number(case, row):
    return f'{case}-EV-{row["number"]:03d}'


def references(data):
    """Resolve every recommendation and every citation within the accepted snapshot."""
    items = data["items"]
    labels = {item["id"]:f"F-{i:03d}" for i,item in enumerate(items,1)}
    files = {r["id"]:evidence_number(data["case"],r) for r in data["overview"]["receipts"]}
    if not labels or len(labels)!=len(items) or any(r["item_id"] not in labels for r in data["recommendations"]):
        raise ValueError("Invalid item reference")
    if any(not item["evidence"] or any(e["receipt_id"] not in files for e in item["evidence"]) for item in items):
        raise ValueError("Invalid evidence reference")
    return labels,files


def count_label(count, noun):
    return f"{count} {noun}" + ("" if count == 1 else "s")


def document(data,extra=None):
    release = data.get("template_release", RELEASE)
    if release not in (RELEASE, AR_RELEASE):
        raise ValueError("Unknown Word template")
    rtl = release == AR_RELEASE
    sections = AR_SECTIONS if rtl else SECTIONS
    line_out = partial(paragraph, rtl=rtl)
    title_out = partial(heading, rtl=rtl)
    grid = partial(table, rtl=rtl)

    def label(key):
        return AR_LABELS.get(key, key) if rtl else key

    labels,files = references(data)
    root = ET.Element(W+"document")
    body = node(root,"body")
    starts = {"cover":0}
    scope = data["overview"]
    line_out(body,"تقرير التقييم     /     KASHIF AI" if rtl else "KASHIF AI     /     ASSESSMENT REPORT",size=23,bold=True,color="076A73")
    line_out(body,data["client"],size=40,bold=True)
    line_out(body,f'{data["reference"]}   ·   {data["case"]}   ·   {data["period"]}',color="435D79")
    starts["summary"] = len(body)
    title_out(body,sections[0])
    line_out(body, (f'النتائج الفريدة {scope["findings"]}   /   الظهورات {len(labels)}   /   ملفات الأدلة {len(files)}'
                    if rtl else "   /   ".join((count_label(scope["findings"], "unique finding"),
                                    count_label(len(labels), "occurrence"),
                                    count_label(len(files), "evidence file")))), bold=True)
    for line in data["text"].splitlines():
        line_out(body,line)
    starts["scope"] = len(body)
    title_out(body,sections[1])
    rows = [(label("Included")," · ".join(scope["scope"]["limits"])),(label("Excluded")," · ".join(scope["scope"]["exclusions"]) or label("None")),
            (label("Coverage gaps"),"\n".join(scope["gaps"]) or label("None recorded"))]
    for op in scope["operations"]:
        if op.get("reason") or op["state"] not in {"done","complete","completed","succeeded"}:
            rows.append((op["source"],label(op["state"])+" · "+(op.get("reason") or label("No reason recorded"))))
    for reading in scope.get("partial",[]):
        rows.append((label("Partial reading"),reading))
    grid(body,("Coverage","Details"),(2300,7400),rows)
    starts["inventory"] = len(body)
    title_out(body,sections[2])
    line_out(body,f'الأصول {scope["assets"]}   /   الخدمات {scope["services"]}   /   العلاقات {scope["relations"]}' if rtl else f'Assets {scope["assets"]}   /   Services {scope["services"]}   /   Relationships {scope["relations"]}')
    inventory = scope.get("inventory",[])
    names = asset_names(inventory)
    if any(names[r["id"]] != r["name"] for r in inventory):
        line_out(body, "تتشابه أسماء بعض السجلات. يميّز رمز A كل سجل ضمن التقييم." if rtl else "Several records share a name. A-codes distinguish records within this assessment.", keep=True)
    grid(body,("Asset","Reported services"),(3550,6150),
          [(names[r["id"]],"\n".join(r["services"]) or label("Not established")) for r in inventory])
    if scope.get("links"):
        grid(body,("From","Relationship","To"),(3500,2700,3500),scope["links"])
    starts["findings"] = len(body)
    title_out(body,sections[3])
    for confirmed,title in ((True,"Confirmed"),(False,"Other assessments")):
        rows = []
        for item in data["items"]:
            value = item["values"]
            if (value["verdict"]=="confirmed")!=confirmed:
                continue
            citations = sorted({files[e["receipt_id"]] for e in item["evidence"]})
            target = names.get(value.get("asset_id"),value.get("asset_id") or label("Not specified"))
            if value.get("service_id"):
                target+="\n"+scope.get("service_names",{}).get(value["service_id"],value["service_id"])
            rows.append((labels[item["id"]],item["title"]+"\n"+target,
                         label(value["verdict"])+"\n"+label(value["severity"])+" · "+(str(value.get("priority") or label("Unranked"))),
                         "\n".join(citations)))
        line_out(body,label(title),keep=True,bold=True)
        grid(body,("Item","Finding and asset","Verdict and risk","Evidence"),(1050,3920,2400,2330),rows)
    starts["recommendations"] = len(body)
    title_out(body,sections[4])
    grid(body,("Item","Recommended action"),(1200,8500),
          [(labels[r["item_id"]],r["body"]) for r in data["recommendations"]])
    starts["evidence"] = len(body)
    title_out(body,sections[5])
    locations = {key:set() for key in files}
    for item in data["items"]:
        for e in item["evidence"]:
            locations[e["receipt_id"]].add(f'{labels[item["id"]]} · {e["locator"]}')
    receipts = scope["receipts"]
    grid(body,("Evidence","Observed","File and SHA-256"),(2240,2600,4860),
          [(files[r["id"]],r.get("observed") or label("Time unknown"),r["original_name"]+"\n"+r["sha256"])
           for r in receipts])
    citations = []
    for row in receipts:
        refs = sorted(locations[row["id"]])
        for i in range(0,len(refs),8):
            batch = refs[i:i+8]
            citations.append((files[row["id"]],"\n".join(batch[:4]),"\n".join(batch[4:])))
    grid(body,("Evidence","Source locations","Source locations (continued)"),(2240,3730,3730),citations)
    if "document" in data:
        from .structured_word import compose
        section = compose(body,data,starts,extra if extra is not None else {},rtl)
    else:
        section = node(body,"sectPr")
    style = data.get("document",{}).get("style",{})
    margin = round(style["margin_mm"]*1440/25.4) if "margin_mm" in style else 0
    node(section,"pgSz",w=11906,h=16838)
    node(section,"pgMar",top=margin or 1040,bottom=margin or 1040,left=margin or 1080,right=margin or 1080,
         header=min(480,margin//2) if margin else 480,footer=min(480,margin//2) if margin else 480,gutter=0)
    node(section,"bidi",val=int(rtl))
    return ET.tostring(root,encoding="utf-8",xml_declaration=True)


def package_parts(data):
    parts = PARTS.copy()
    xml = document(data,parts)
    if len(xml)>LIMIT or sum(map(len,parts.values()))>LIMIT:
        raise ValueError("Oversized report")
    return {**parts,"word/document.xml":xml}


def render(data):
    stream = BytesIO()
    with ZipFile(stream,"w") as package:
        for part, content in package_parts(data).items():
            package.writestr(ZipInfo(part),content,compress_type=ZIP_DEFLATED)
    return stream.getvalue()


def verify(body, data):
    """Verify the exact package being issued, including parts, CRC, headings and links."""
    try:
        with ZipFile(BytesIO(body)) as package:
            parts = package.infolist()
            expected_parts = package_parts(data)
            if (len(body)>LIMIT or len(parts)!=len(expected_parts) or any(p.file_size>LIMIT for p in parts)
                or any(package.read(path)!=expected for path,expected in expected_parts.items())):
                raise ValueError("Unexpected package")
            root = ET.fromstring(expected_parts["word/document.xml"])
    except (BadZipFile,KeyError,ET.ParseError,RuntimeError) as error:
        raise ValueError("Invalid document") from error
    labels,files = references(data)
    text = "".join(root.itertext())
    sections = AR_SECTIONS if data.get("template_release")==AR_RELEASE else SECTIONS
    if not all(term in text for term in (*sections,*labels.values(),*files.values())):
        raise ValueError("Missing report section or citation")
