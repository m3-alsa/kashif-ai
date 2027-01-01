"""Print Kashif's verified Word subset offline. Never open submitted files in a browser."""
import base64
from html import escape
from io import BytesIO
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile
import zlib

from .document import FONTS, raster
from .word import LIMIT, W


class RenderFailure(Exception):
    """No usable artifact was produced. The caller must abort issuance."""


def _browser():
    if os.name == "nt":
        for root in ("ProgramFiles", "ProgramFiles(x86)"):
            for name in ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"):
                if root in os.environ and (file := Path(os.environ[root]) / name).is_file():
                    return str(file)
    else:
        for name in ("chromium", "chromium-browser", "google-chrome", "microsoft-edge"):
            if file := shutil.which(name):
                return file
    raise RenderFailure("A local Chromium installation is required")


def _check(valid):
    if not valid:
        raise RenderFailure("Unsupported report or incomplete PDF")


def _xml(package, name):
    source = package.read(name)
    _check(b"<!" not in source and b"\0" not in source)
    return ET.fromstring(source)


def _image(package, drawing):
    relation = drawing.find(".//{*}blip").get(
        "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
    _check(re.fullmatch(r"rId[1-9]\d?", relation))
    # Images in structured_word are sequential. Never read a relationship target as a URL or path.
    for fmt in ("png", "jpeg"):
        name = f"word/media/image{relation[3:]}.{fmt}"
        if name in package.namelist():
            uri = f"data:image/{fmt};base64," + base64.b64encode(package.read(name)).decode("ascii")
            raster(uri)
            width = int(drawing.find(".//{*}extent").get("cx")) / 9525
            _check(0 < width <= 2048)
            return f'<img src="{uri}" style="width:{width}px" alt="">'
    raise RenderFailure("Missing report image")


def _run(package, run):
    content = []
    for child in run:
        if child.tag == W+"t":
            content.append(escape(child.text or ""))
        elif child.tag == W+"br":
            content.append("<br>")
        elif child.tag == W+"drawing":
            content.append(_image(package, child))
        else:
            _check(child.tag in (W+"rPr", W+"tab"))
    style = []
    props = run.find(W+"rPr")
    if props is not None:
        for tag, css in (("b", "font-weight:bold"), ("i", "font-style:italic"),
                         ("u", "text-decoration:underline")):
            if props.find(W+tag) is not None:
                style.append(css)
        color = props.find(W+"color").get(W+"val")
        size = int(props.find(W+"sz").get(W+"val")) / 2
        font = props.find(W+"rFonts").get(W+"cs" if props.find(W+"rtl") is not None else W+"ascii")
        _check(font in FONTS and re.fullmatch("[0-9a-fA-F]{6}", color) and 4 <= size <= 50)
        style.extend((f"color:#{color}", f"font-size:{size}pt", f"font-family:'{font}',Arial,sans-serif"))
    return f'<span style="{";".join(style)}">{"".join(content)}</span>'


def _paragraph(package, line, anchor=""):
    if line.find(f'.//{W}br[@{W}type="page"]') is not None:
        return '<div style="break-before:page"></div>'
    props = line.find(W+"pPr")
    style, direction = [], "ltr"
    if props is not None:
        direction = "rtl" if props.find(W+"bidi").get(W+"val") == "1" else "ltr"
        align = props.find(W+"jc").get(W+"val")
        _check(align in ("left", "right", "center"))
        spacing = int(props.find(W+"spacing").get(W+"after")) / 20
        style.extend((f"text-align:{align}", f"margin-bottom:{spacing}pt"))
        if props.find(W+"keepNext") is not None:
            style.append("break-after:avoid")
    content = []
    for child in line:
        if child.tag == W+"r":
            content.append(_run(package, child))
        elif child.tag == W+"hyperlink":
            target = child.get(W+"anchor")
            _check(re.fullmatch(r"sec\d{1,2}", target))
            label = "".join(_run(package, r) for r in child.findall(W+"r"))
            content.append(f'<a href="#{target}">{label}</a>')
        else:
            _check(child.tag in (W+"pPr", W+"fldSimple"))
    return f'<p{anchor} dir="{direction}" style="{";".join(style)}">{"".join(content)}</p>'


def _table(package, grid):
    widths = [int(col.get(W+"w")) for col in grid.findall(f"{W}tblGrid/{W}gridCol")]
    _check(widths and min(widths) > 0)
    direction = "rtl" if grid.find(f"{W}tblPr/{W}bidiVisual").get(W+"val") == "1" else "ltr"
    html = [f'<table dir="{direction}"><colgroup>']
    html.extend(f'<col style="width:{width/sum(widths):.4%}">' for width in widths)
    html.append("</colgroup><thead>")
    for i, row in enumerate(grid.findall(W+"tr")):
        html.append('<tr style="break-inside:avoid">' if row.find(f"{W}trPr/{W}cantSplit") is not None else "<tr>")
        for cell in row.findall(W+"tc"):
            fill = cell.find(f"{W}tcPr/{W}shd").get(W+"fill")
            _check(re.fullmatch("[0-9a-fA-F]{6}", fill))
            html.append(f'<td style="background:#{fill}">{_paragraph(package, cell.find(W+"p"))}</td>')
        html.append("</tr>" if i else "</tr></thead><tbody>")
    return "".join(html) + "</tbody></table>"


def _css_string(value):
    # Keep authored text out of both CSS syntax and HTML end tags.
    return '"' + "".join(f"\\{ord(c):x} " for c in value) + '"'


def _html(word):
    _check(isinstance(word, bytes) and 0 < len(word) <= LIMIT)
    with ZipFile(BytesIO(word)) as package:
        parts = package.infolist()
        _check(len(parts) <= 72 and len({p.filename for p in parts}) == len(parts)
               and sum(part.file_size for part in parts) <= LIMIT)
        body = _xml(package, "word/document.xml").find(W+"body")
        page = body.find(W+"sectPr")
        margin = page.find(W+"pgMar")
        margins = " ".join(f"{int(margin.get(W+side))/20}pt" for side in ("top", "right", "bottom", "left"))
        rtl = page.find(W+"bidi").get(W+"val") == "1"
        direction = "rtl" if rtl else "ltr"
        head, foot, watermark, counters = "", "", "", ""
        if "word/header1.xml" in package.namelist():
            top = _xml(package, "word/header1.xml")
            head = "".join(top.itertext())
            mark = top.find(".//{urn:schemas-microsoft-com:vml}textpath")
            if mark is not None:
                watermark = escape(mark.get("string"))
        if "word/footer1.xml" in package.namelist():
            bottom = _xml(package, "word/footer1.xml")
            foot = "".join(t.text or "" for t in bottom.findall(f"{W}p/{W}r/{W}t"))
            if bottom.find(f".//{W}fldSimple") is not None:
                foot = foot.removesuffix("      / ")
                counters = ' "   " counter(page) " / " counter(pages)'
        blocks, anchor = [], ""
        for element in body:
            if element.tag == W+"p":
                blocks.append(_paragraph(package, element, anchor))
                anchor = ""
            elif element.tag == W+"tbl":
                blocks.append(_table(package, element))
            elif element.tag == W+"bookmarkStart":
                name = element.get(W+"name")
                _check(re.fullmatch(r"sec\d{1,2}", name))
                anchor = f' id="{name}"'
            else:
                _check(element.tag in (W+"bookmarkEnd", W+"sectPr"))
        _check(blocks)
    return f"""<!doctype html><html dir="{direction}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'">
<title>Kashif AI</title><style>
@page {{ size:A4; margin:{margins}; font:9pt Arial,sans-serif; color:#516276;
  @top-center {{ content:{_css_string(head)}; direction:{direction}; overflow-wrap:anywhere }}
  @bottom-center {{ content:{_css_string(foot)}{counters}; direction:{direction}; overflow-wrap:anywhere }}
}}
body {{ margin:0; print-color-adjust:exact; font:10pt Arial,sans-serif; overflow-wrap:anywhere }}
p {{ margin:0; white-space:pre-wrap; line-height:1.28 }}
p:empty {{ height:4pt }}
table {{ table-layout:fixed; width:100%; border-collapse:collapse }}
td {{ padding:3.9pt; vertical-align:top }}
img {{ display:block; max-width:100%; height:auto; break-inside:avoid }}
aside {{ position:fixed; top:45%; width:100%; text-align:center; transform:rotate(-35deg);
         font:bold 32pt Arial,sans-serif; opacity:.12; color:#475569; z-index:1 }}
</style><body><aside>{watermark}</aside>{"".join(blocks)}</body></html>"""


def render_pdf(word: bytes) -> bytes:
    """Call only after word.verify. Use a separate profile, a bounded wait and no remote assets."""
    try:
        html = _html(word)
        with tempfile.TemporaryDirectory(prefix="kashif-print-") as temp:
            root = Path(temp).resolve()
            source, output = root/"report.html", root/"report.pdf"
            source.write_text(html, encoding="utf-8")
            desktop = os.environ.get("KASHIF_ENV") == "desktop"
            if desktop or (os.environ.get("KASHIF_ENV") == "test" and os.environ.get("KASHIF_TEST_DESKTOP_PDF") == "1"):
                # Keep the deployed absolute path fixed. Only disposable tests may use PATH.
                command = ["/usr/bin/weasyprint" if desktop else "weasyprint", "--uncompressed-pdf", str(source), str(output)]
            else:
                command = [_browser(), "--headless", "--disable-background-networking", "--disable-sync",
                           "--disable-component-update", "--disable-extensions", "--disable-breakpad",
                           "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                           "--host-resolver-rules=MAP * ~NOTFOUND", "--no-pdf-header-footer",
                           f"--user-data-dir={root/'profile'}", f"--print-to-pdf={output}", source.as_uri()]
            # The renderer has no use for the web process's database or application credentials.
            allowed = {"PATH","SYSTEMROOT","SYSTEMDRIVE","WINDIR","PROGRAMFILES","PROGRAMFILES(X86)",
                       "LOCALAPPDATA","APPDATA","USERPROFILE","LANG","LC_ALL","TZ","COMSPEC"}
            environment = {k:v for k,v in os.environ.items() if k.upper() in allowed}
            environment.update(HOME=temp,TEMP=temp,TMP=temp,TMPDIR=temp)
            subprocess.run(command, cwd=root, env=environment, timeout=30, check=True, stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            _check(0 < output.stat().st_size <= LIMIT)
            pdf = output.read_bytes()
            _check(pdf.startswith(b"%PDF-") and pdf.rstrip().endswith(b"%%EOF")
                   and b"/Type /Page" in pdf and b"/Font" in pdf and b"file://" not in pdf
                   and b"/URI" not in pdf and ("<img " not in html or b"/Image" in pdf)
                   and ('href="#sec' not in html or b"/Link" in pdf))
            return pdf
    except (OSError, BadZipFile, ET.ParseError, RuntimeError, ValueError, TypeError, KeyError,
            AttributeError, OverflowError, zlib.error, subprocess.SubprocessError) as exc:
        raise RenderFailure("Local report rendering failed") from exc
