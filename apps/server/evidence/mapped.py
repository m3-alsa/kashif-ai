"""Declarative result records from saved files. Standard library only, no application state."""
import csv
from io import StringIO
from ipaddress import ip_address
import json
import re

if __package__:
    from . import structured, tabular, extensions
else:
    import structured
    import tabular
    import extensions

MEDIA = {"mapped_csv":"text/csv", "mapped_json":"application/json",
         "mapped_jsonl":"application/x-ndjson", "mapped_xml":"application/xml",
         "mapped_yaml":"application/yaml", "mapped_installed":"text/plain", **tabular.MEDIA}
REQUIRED = ("address", "identifier", "name", "severity")
FIELDS = REQUIRED + ("port", "description", "recommendation", "cve", "evidence")
LEVELS = ("critical", "high", "medium", "low", "info", "unknown")
LEVEL_KEYS = tuple("level_"+key for key in LEVELS)
LIMIT = 5000
KEY = re.compile(r"[\w -]{1,80}")
PART = re.compile(r"([\w -]{1,80})(?:\[([0-9]{1,4})\])?")


class BadField(ValueError):
    """Only a bounded source location crosses the worker boundary."""


def path_parts(path, *, xml=False):
    parts = path.split(".")
    if len(parts)>8:
        raise ValueError
    for pos,item in enumerate(parts):
        if xml and pos==len(parts)-1 and (item=="#text" or re.fullmatch(r"@[\w-]{1,79}",item)):
            yield item,None
            continue
        match = PART.fullmatch(item)
        if not match or item != item.strip():
            raise ValueError
        yield match.groups()


def validate(source, options):
    """Profiles contain literal labels and a bounded path grammar, never expressions."""
    if source not in MEDIA or not isinstance(options,dict) or options.get("index_rejected")!="true":
        raise ValueError
    selector = tabular.SELECTORS.get(source)
    if source=="mapped_installed":
        extensions.resolve(options)
    if selector and selector not in options:
        raise ValueError
    for key,value in options.items():
        if not isinstance(value,str) or len(value)>96 or value!=value.strip():
            raise ValueError
        if source=="mapped_installed" and key in ("adapter","stamp"):
            continue
        if selector and key==selector:
            if selector=="separator":
                if value not in tabular.SEPARATORS:
                    raise ValueError
            elif not re.fullmatch(r"[1-9]|1[0-6]",value):
                raise ValueError
        elif key in FIELDS or key=="records":
            if not value:
                continue
            if key=="records" and source not in ("mapped_json","mapped_xml","mapped_yaml"):
                raise ValueError
            if source=="mapped_installed":
                if not KEY.fullmatch(value):
                    raise ValueError
            elif key=="records" and source=="mapped_xml":
                if len(value.split("."))>8 or not all(re.fullmatch(r"[\w-]{1,80}",p) for p in value.split(".")):
                    raise ValueError
            elif source=="mapped_csv" or selector:
                if not re.fullmatch(r"[\w .-]{1,80}",value):
                    raise ValueError
            else:
                tuple(path_parts(value,xml=source=="mapped_xml"))
        elif key=="tool":
            if not re.fullmatch(r"[\w .-]{1,80}",value):
                raise ValueError
        elif key in LEVEL_KEYS:
            if value and not KEY.fullmatch(value):
                raise ValueError
        elif key!="index_rejected":
            raise ValueError
    if not all(options.get(key) for key in (*REQUIRED,"tool")):
        raise ValueError
    if source=="mapped_xml" and not options.get("records"):
        raise ValueError
    for group in (FIELDS,LEVEL_KEYS):
        names = [options[key].casefold() for key in group if options.get(key)]
        if len(set(names)) != len(names):
            raise ValueError
    for level in LEVELS:
        alias = options.get("level_"+level,"").casefold()
        if alias in LEVELS and alias!=level:
            raise ValueError


def lookup(record, path, *, xml=False):
    value = record
    for key,index in path_parts(path,xml=xml):
        if not isinstance(value,dict):
            raise ValueError
        value = value[key]
        if index is not None:
            if not isinstance(value,list):
                raise ValueError
            value = value[int(index)]
        elif xml and isinstance(value,list):
            if len(value)!=1:
                raise ValueError
            value = value[0]
    return value


def convert(key, raw, options):
    if type(raw) not in (int,str) or len(str(raw))>240:
        raise ValueError
    value = str(raw).strip()
    if not value or any(ord(c)<32 or 0xd800<=ord(c)<=0xdfff for c in str(raw)):
        raise ValueError
    if key=="address":
        if "%" in value:
            raise ValueError
        try:
            return str(ip_address(value))
        except ValueError:
            if re.fullmatch(r"[\d.]+",value) or not all(
                    re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?",part)
                    for part in value.split(".")):
                raise ValueError from None
            return value.lower()
    if key=="port":
        if not re.fullmatch(r"[0-9]{1,5}",value) or not 1<=int(value)<=65535:
            raise ValueError
        return str(int(value))
    if key=="severity":
        for level in LEVELS:
            if value.casefold() in (level, options.get("level_"+level,"").casefold()):
                return level
        raise ValueError
    if key=="cve":
        if not re.fullmatch(r"CVE-[0-9]{4}-[0-9]{4,}",value.upper()):
            raise ValueError
        return value.upper()
    return value


def normalize(record, options, locator, *, columns=None, xml=False):
    """Retain just mapped raw scalars, separately from their normalized representations."""
    fields = {"tool":options["tool"]}
    raw, paths = fields.copy(), {"tool":"profile / tool"}
    for key in FIELDS:
        path = options.get(key)
        if not path:
            if key in REQUIRED:
                raise BadField(locator+" / "+key)
            continue
        label = columns.get(path.casefold(),path) if columns is not None else path
        where = locator+" / "+label
        try:
            v = record[label] if columns is not None else lookup(record,path,xml=xml)
        except (KeyError,IndexError):
            if key not in REQUIRED:
                continue
            raise BadField(where) from None
        except (ValueError,TypeError):
            raise BadField(where) from None
        if key not in REQUIRED and (v is None or v==""):
            continue
        try:
            fields[key] = convert(key,v,options)
        except ValueError:
            raise BadField(where) from None
        raw[key], paths[key] = v, where
    return dict(kind="result",locator=locator,fields=fields,raw=raw,paths=paths)


def unique(pairs):
    result = dict(pairs)
    if len(result)!=len(pairs):
        raise ValueError
    return result


def reject_constant(_):
    raise ValueError


def document(content):
    return json.loads(content,object_pairs_hook=unique,parse_constant=reject_constant)


def records(source, content, options):
    if source=="mapped_installed":
        spec = extensions.resolve(options)
        for n,row in extensions.pairs(content,spec):
            yield normalize(row,options,f"{spec['id']} line {n}")
    elif source in tabular.MEDIA:
        rows = tabular.table_rows(source,content,options)
        loc,header,_ = next(rows,("header",[],None))
        names = [cell.strip() for cell in header]
        columns = {name.casefold():name for name in names}
        if not 2<=len(names)<=256 or len(columns)!=len(names) or not all(names):
            raise BadField(loc)
        for loc,row,cells in rows:
            if cells is not None and len(row)<len(names):
                row += [""]*(len(names)-len(row))
            if len(row)!=len(names):
                raise BadField(loc)
            result = normalize(dict(zip(names,row)),options,loc,columns=columns)
            if cells is not None:
                for field in result["fields"].keys()-{"tool"}:
                    label = columns[options[field].casefold()]
                    cell = cells[names.index(label)]
                    result["paths"][field] = f"sheet {options['sheet']} / {cell} / {label}"
            yield result
    elif source=="mapped_xml":
        for path,row in structured.xml_rows(content,options["records"]):
            yield normalize(row,options,path,xml=True)
    elif source=="mapped_csv":
        first = content.partition("\n")[0]
        delimiter = ";" if ";" in first and "," not in first else ","
        rows = csv.reader(StringIO(content,newline=""),delimiter=delimiter,strict=True)
        names = [cell.strip() for cell in next(rows,[])]
        columns = {name.casefold():name for name in names}
        if not 2<=len(names)<=256 or len(columns)!=len(names) or not all(names):
            raise BadField("record 1")
        for i,row in enumerate(rows,2):
            if not row:
                continue
            if len(row)!=len(names):
                raise BadField(f"record {i}")
            yield normalize(dict(zip(names,row)),options,f"record {i}",columns=columns)
    elif source=="mapped_jsonl":
        for i,line in enumerate(StringIO(content),1):
            if line.strip():
                try:
                    record = document(line)
                except (ValueError,RecursionError):
                    raise BadField(f"line {i}") from None
                yield normalize(record,options,f"line {i}")
    else:
        data = structured.yaml_tree(content) if source=="mapped_yaml" else document(content)
        root = options.get("records")
        if root:
            try:
                data = lookup(data,root)
            except (KeyError,IndexError,ValueError):
                raise BadField(root) from None
        if isinstance(data,dict):
            yield normalize(data,options,root or "$")
        elif isinstance(data,list):
            for index,item in enumerate(data):
                yield normalize(item,options,f"{root or '$'}[{index}]")
        else:
            raise BadField(root or "$")
