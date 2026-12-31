"""Data-only XML and block YAML. No application imports, file resolution or constructors."""
import json
import re
from xml.parsers import expat

MAX_DEPTH = 16
MAX_NODES = 80_000
MAX_BYTES = 8 * 1024 * 1024


def reject(*_):
    raise ValueError("Invalid structured document")


def inventory_xml(content):
    """Check the prolog without resolving resources. Only strip an inert inventory DTD."""
    if "\x00" in content:
        reject()
    parser = expat.ParserCreate()
    root = None
    doctype = stylesheet = False

    def declared(name, system, public, subset):
        nonlocal doctype
        if (name != "nmaprun" or system is not None or public is not None or subset
                or content.count("<!DOCTYPE") != 1 or "<!DOCTYPE nmaprun>" not in content):
            reject()
        doctype = True

    def instruction(name, _data):
        nonlocal stylesheet
        if root is not None or stylesheet or name != "xml-stylesheet":
            reject()
        stylesheet = True

    def start(name, _attributes):
        nonlocal root
        root = name
        parser.StartElementHandler = None

    parser.EntityDeclHandler = parser.ExternalEntityRefHandler = reject
    parser.StartDoctypeDeclHandler = declared
    parser.ProcessingInstructionHandler = instruction
    parser.StartElementHandler = start
    try:
        parser.Parse(content, True)
    except expat.ExpatError:
        reject()
    if (doctype or stylesheet) and root != "nmaprun":
        reject()
    # ElementTree discards processing instructions. Do not alter stored bytes.
    return content.replace("<!DOCTYPE nmaprun>", "", 1) if doctype else content


def xml_tree(content):
    """Retain sibling order. DTDs, entity declarations and processing instructions are forbidden."""
    parser = expat.ParserCreate()
    parser.StartDoctypeDeclHandler = parser.EntityDeclHandler = reject
    parser.ExternalEntityRefHandler = parser.ProcessingInstructionHandler = reject
    stack, top = [], {}
    count = 0

    def start(name, attrs):
        nonlocal count
        count += 1 + len(attrs)
        if count > MAX_NODES or len(stack) >= MAX_DEPTH:
            reject()
        stack.append((name, {"@"+k:v for k,v in attrs.items()}, []))

    def end(name):
        _, obj, chunks = stack.pop()
        scalar = "".join(chunks)
        if obj and scalar.strip():
            if any(not key.startswith("@") for key in obj):
                reject()
            obj["#text"] = scalar
        parent = stack[-1][1] if stack else top
        parent.setdefault(name, []).append(obj or scalar)

    def add(text):
        if stack:
            stack[-1][2].append(text)

    parser.StartElementHandler, parser.EndElementHandler = start, end
    parser.CharacterDataHandler = add
    try:
        parser.Parse(content, True)
    except expat.ExpatError:
        reject()
    return top


def xml_rows(content, selector):
    """Use a literal path from the document root, never XPath or a query language."""
    parts = selector.split(".")
    nodes = [("", xml_tree(content))]
    for name in parts:
        nodes = [(path+"/"+name+f"[{i}]", child)
                 for path, parent in nodes if isinstance(parent,dict)
                 for i,child in enumerate(parent.get(name,()),1)]
        if not nodes:
            reject()
    for path, record in nodes:
        # The root is unique. Nested repeated elements carry their original index.
        yield path.replace("[1]/","/",1), record


def yaml_scalar(value):
    """Only literal scalars. Quoting preserves numeric IDs and indicator characters."""
    if not value or value.startswith(("!","&","*","|",">","%","@","[","{","]","}","~")):
        reject()
    if value.startswith('"'):
        scalar, end = json.JSONDecoder().raw_decode(value)
        if value[end:] and not value[end:].startswith(" #"):
            reject()
        return scalar
    if value.startswith("'"):
        quoted = re.fullmatch(r"'((?:[^']|'')*)'(?: +#.*)?",value)
        if not quoted:
            reject()
        return quoted[1].replace("''","'")
    if ": " in value or value.endswith(":") or value.startswith(("- ","? ")):
        reject()
    if re.fullmatch(r"-?(?:0|[1-9][0-9]{0,17})",value):
        return int(value)
    if value.casefold() in ("true","false","null"):
        return {"true":True,"false":False,"null":None}[value.casefold()]
    return value


def yaml_tree(content):
    """Single block-style document of mappings and lists. Reject unsupported syntax early."""
    lines = []
    started = ended = False
    for line in content.splitlines():
        if "\t" in line or "\0" in line or len(line)>8192:
            reject()
        item = line.lstrip(" ")
        if not item or item.startswith("#"):
            continue
        if ended:
            reject()
        if line.rstrip()=="---" and not started:
            started = True
            continue
        if line.rstrip()=="...":
            ended = True
            continue
        started = True
        indent = len(line)-len(item)
        if indent>128 or len(lines)>=MAX_NODES:
            reject()
        if item=="-" or item.startswith("- "):
            lines.append((indent,None))
            indent += len(item)-len(item[1:].lstrip())
            item = item[1:].lstrip()
            if not item or item.startswith("#"):
                continue
        lines.append((indent,item.rstrip()))

    def block(pos,depth,*,indentless=False):
        if depth>MAX_DEPTH or pos>=len(lines):
            reject()
        indent, first = lines[pos]
        sequence = first is None
        obj = [] if sequence else {}
        while pos<len(lines) and lines[pos][0]>=indent:
            current, item = lines[pos]
            if indentless and current==indent and item is not None:
                break
            if current!=indent or sequence!=(item is None):
                reject()
            pos += 1
            if sequence:
                if pos>=len(lines) or lines[pos][0]<=indent:
                    reject()
                value,pos = block(pos,depth+1)
                obj.append(value)
                continue
            pair = re.fullmatch(r"([\w -]{1,80}):(?: +(.*))?",item)
            if not pair:
                # A scalar list entry may occupy one line only.
                if obj or (pos<len(lines) and lines[pos][0]>=indent):
                    reject()
                return yaml_scalar(item),pos
            key, value = pair.groups()
            if key in obj or key!=key.strip():
                reject()
            if value and not value.startswith(('"',"'")):
                value = value.split(" #",1)[0].rstrip()
            if not value or value.startswith("#"):
                same = pos<len(lines) and lines[pos]==(indent,None)
                if pos>=len(lines) or (lines[pos][0]<=indent and not same):
                    reject()
                obj[key],pos = block(pos,depth+1,indentless=same)
            else:
                obj[key] = yaml_scalar(value)
        return obj,pos

    if not lines or lines[0][0]!=0:
        reject()
    value,stop = block(0,1)
    if stop!=len(lines) or not isinstance(value,(dict,list)):
        reject()
    return value
