"""Build the local atlas from its editable, uncompressed draw.io source."""
from pathlib import Path
from hashlib import sha256
from html import escape
from math import atan2, degrees
from xml.etree import ElementTree as ET
import re
import os
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "kashif-atlas.drawio"


def codes(text):
    """Expand identifiers once, so S1 cannot match S10 and S10 can match S8–S12."""
    keys = set()
    for prefix, first, last in re.findall(r'\b([KSD])(\d+)(?:\s*[–—-]\s*\1?(\d+))?\b', text):
        if int(last or first) - int(first) not in range(1000):
            raise ValueError(f"Invalid range {prefix}{first}–{last}")
        for n in range(int(first), int(last or first) + 1):
            keys.add(prefix.lower() + str(n).zfill(2 if prefix != "S" else 1))
    return " ".join(sorted(keys))


def style(cell):
    return dict(k.split('=', 1) for k in cell.get('style', '').split(';') if '=' in k)


def paint(value):
    if not re.fullmatch('none|#[0-9a-fA-F]{6}', value):
        raise ValueError(f"Unsupported paint {value}")
    return value


def render(diagram):
    """Render the shapes, nested cards, anchored edges and explicit waypoints used here."""
    tree = diagram.find("mxGraphModel/root")
    if tree is None:
        raise ValueError("Save the draw.io file as uncompressed XML")
    cells = {n.attrib['id']: n for n in tree}
    if len(cells) != len(tree):
        raise ValueError("Duplicate cell IDs")
    pos, edges, back, fore, labels = {}, [], [], [], []
    for cell in tree:
        if not cell.get("vertex"):
            continue
        g, s = cell.find("mxGeometry"), style(cell)
        kind = cell.get("style").split(";")[0]
        if kind not in ("ellipse", "rhombus", "rounded=0", "rounded=1", "text"):
            raise ValueError(f"Unsupported shape {kind}")
        x, y, w, h = (float(g.get(k, 0)) for k in ('x', 'y', 'width', 'height'))
        parent = cell.attrib['parent']
        if parent != '1':
            x += pos[parent][0]
            y += pos[parent][1]
        pos[cell.attrib["id"]] = (x, y, w, h)
        if not (0 <= x <= 1440-w+0.1 and 0 <= y <= 960-h+0.1):
            raise ValueError(f"Out of bounds {diagram.get('name')} {cell.attrib['id']}")
        cx, cy = x+w/2, y+h/2
        radius = float(s.get('arcSize', 0))/2
        if kind == "ellipse":
            shape = f'ellipse cx="{cx}" cy="{cy}" rx="{w/2}" ry="{h/2}"'
        elif kind == "rhombus":
            shape = f'polygon points="{cx},{y} {x+w},{cy} {cx},{y+h} {x},{cy}"'
        else:
            shape = f'rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}"'
        fill, border = paint(s['fillColor']), paint(s['strokeColor'])
        if w and (fill != 'none' or border != 'none'):
            layer = fore if kind == 'text' else back
            layer.append(f'<{shape} fill="{fill}" stroke="{border}" stroke-width="1.6"/>')
        if not cell.get("value"):
            continue
        lines = cell.get("value").splitlines()
        direction = 'rtl' if s.get('textDirection') == 'rtl' else 'ltr'
        align = s['align']
        tx = {'left': x, 'center': cx, 'right': x+w}[align]
        anchor = 'middle' if align == 'center' else 'start' if (align == 'left') == (direction == 'ltr') else 'end'
        font = float(s['fontSize'])
        weight = 700 if s.get('fontStyle') == '1' else 400
        limit = w * (.54 if kind == 'rhombus' else .83 if kind == 'ellipse' else .85 if radius >= h/2 else .975 if kind == 'text' else .935)
        for j, line in enumerate(lines):
            ty = cy + (j-(len(lines)-1)/2)*font*1.36
            labels.append(f'<text data-max="{limit}" x="{tx}" y="{ty}" text-anchor="{anchor}" '
                          f'dominant-baseline="central" direction="{direction}" fill="{paint(s["fontColor"])}" '
                          f'font-size="{font}" font-weight="{weight}">{escape(line)}</text>')

    for cell in tree:
        if not cell.get('edge'):
            continue
        s = style(cell)

        def anchor(end, prefix):
            x, y, w, h = pos[cell.attrib[end]]
            return x+w*float(s[prefix+'X']), y+h*float(s[prefix+'Y'])

        path = [anchor('source', 'exit')]
        path.extend((float(n.attrib['x']), float(n.attrib['y'])) for n in cell.findall('mxGeometry/Array/mxPoint'))
        path.append(anchor('target', 'entry'))
        points = ' '.join(f'{x},{y}' for x, y in path)
        col = paint(s['strokeColor'])
        dash = 'stroke-dasharray="7 5"' if s.get('dashed') == '1' else ''
        edges.append(f'<polyline points="{points}" stroke="{col}" fill="none" stroke-width="{float(s["strokeWidth"])}" {dash}/>')
        if s.get('endArrow') != 'none':
            (x0, y0), (x, y) = path[-2:]
            angle = degrees(atan2(y-y0, x-x0))
            edges.append(f'<path transform="translate({x} {y}) rotate({angle})" d="M0 0L-11 -5L-11 5Z" fill="{col}"/>')
    return ''.join(back+edges+fore+labels), cells


def check_relations(doc):
    """Catch missing entity pairs and lost dual roles across the two ER sources."""
    from collections import Counter
    expected, actual = Counter(), Counter()
    for path in HERE.glob('*-erd.mmd'):
        for left, right in re.findall(r'^\s+(\w+) +\S+ +(\w+) +:', path.read_text('utf8'), re.M):
            expected[tuple(sorted((left, right)))] += 1
    for diagram in doc:
        tree = diagram.find('mxGraphModel/root')
        if tree is None:
            raise ValueError("Uncompressed XML required")
        if 'ER MODEL' not in tree.find("mxCell[@id='v4']").get('value'):
            continue
        tables = {}
        for node in tree:
            if node.get('parent') != '1' and node.get('value'):
                tables.setdefault(node.get('parent'), node.get('value'))
        for edge in tree.findall("mxCell[@edge='1']"):
            actual[tuple(sorted(tables[edge.get(side)] for side in ('source', 'target')))] += 1
    if not expected or expected - actual:
        raise ValueError(f"Check ER coverage: {expected - actual}")
    print(len(expected), "ER entity pairs represented")


def build():
    raw = SOURCE.read_bytes()
    doc = ET.fromstring(raw)
    check_relations(doc)
    revision = doc.get('revision')
    nav, sheets, group = [], [], ''
    for i, diagram in enumerate(doc, 1):
        drawing, cells = render(diagram)
        key = diagram.attrib["id"]
        no = f'{i:02}'
        title = cells["v5"].get('value')
        if key != 'p'+no or diagram.get('name') != no+'  '+title:
            raise ValueError(f'Check page identity {i}')
        family = cells["v6"].get('value').split('/')[0].strip()
        if family.isnumeric():
            family = 'Platform'
        if group != family:
            nav.append('<h3>'+escape(family)+'</h3>')
            group = family
        text = ' '.join(n.get('value', '') for n in cells.values()).replace('\n',' ')
        kind = cells["v4"].get('value').split('/')[-1].strip()
        nav.append(f'<a href="#{key}" data-desc="{escape(text)}" data-codes="{codes(text)}">'
                   f'<b>{no}</b><span>{escape(title)}<small>{escape(kind)}</small></span></a>')
        sheets.append(f'<section class="sheet" id="{key}"><svg viewBox="0 0 1440 960" xmlns="http://www.w3.org/2000/svg" '
                      f'aria-label="{escape(title)}" role="img"><title>{escape(title)}</title>{drawing}</svg></section>')
    html = (HERE/'atlas-view.template').read_text('utf8')
    for name, value in [('REV',escape(revision)), ('COUNT',str(len(doc))), ('HASH',sha256(raw).hexdigest()),
                        ('NAV',''.join(nav)), ('PAGES','\n'.join(sheets))]:
        html = html.replace('{{'+name+'}}', value)
    with tempfile.TemporaryDirectory(dir=HERE) as tmp:
        base = Path(tmp)/'kashif-atlas'
        base.with_suffix('.html').write_text(html, encoding='utf8')
        subprocess.run(['node', str(HERE/'print-atlas.cjs'), str(base), str(len(doc))], check=True)
        pdf = str(base.with_suffix('.pdf'))
        info = subprocess.check_output([os.getenv('PDFINFO','pdfinfo'), pdf]).decode(errors='replace')
        if not re.search(rf"Pages:\s+{len(doc)}\b", info):
            raise ValueError('Unexpected PDF page count')
        preview = Path(tmp)/'kashif-overview'
        subprocess.run([os.getenv('PDFTOPPM','pdftoppm'),'-singlefile','-scale-to','1440','-png',pdf,str(preview)], check=True)
        for name in ['kashif-atlas.html','kashif-atlas.pdf','kashif-overview.png']:
            (Path(tmp)/name).replace(HERE/name)
    print(revision, len(doc), 'pages verified', sha256(raw).hexdigest()[:12])


if __name__ == '__main__':
    build()
