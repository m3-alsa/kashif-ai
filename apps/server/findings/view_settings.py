"""Data-only view settings. No selections, capabilities or stored result rows."""
from urllib.parse import parse_qsl
from uuid import UUID

from .rules import LEVELS

COLUMNS = {"title", "severity", "asset_name", "source", "verdict", "last_seen"}
KEYS = {"name","size","spacing","columns","widths","hidden","sticky","order","filters"}
FOCUS = {"pending","needs-priority","urgent","needs-review"}
REFERENCE = {"reading_id","batch_id","attempt_id","operation_id","asset_id"}


def valid_filters(value):
    if not isinstance(value,str) or len(value)>2048:
        return False
    try:
        pairs = parse_qsl(value,strict_parsing=True,keep_blank_values=True,max_num_fields=10,errors="strict")
        if len(dict(pairs))!=len(pairs):
            return False
        for key,text in pairs:
            if not text.strip() or any(ord(c)<32 for c in text):
                return False
            if key in REFERENCE:
                if str(UUID(text))!=text:
                    return False
            elif key=="q":
                if len(text)>120:
                    return False
            elif text not in {"severity":LEVELS, "verdict":("pending","potential","confirmed","false_positive","inconclusive"),
                              "focus":FOCUS}.get(key,()):
                return False
    except ValueError:
        return False
    return True


def valid_order(value):
    if not isinstance(value,str):
        return False
    if value=="priority":
        return True
    names = [s.removeprefix("-") for s in value.split(",")]
    return len(names)<=3 and len(names)==len(set(names)) and set(names)<=COLUMNS


def valid_views(views):
    if not isinstance(views,list) or len(views)>8:
        return False
    names = set()
    for view in views:
        if not isinstance(view,dict) or view.keys()!=KEYS:
            return False
        name = view["name"]
        if (not isinstance(name,str) or not 0<len(name)<=60 or not name.isprintable() or name!=name.strip()
                or name.casefold() in names):
            return False
        names.add(name.casefold())
        for field in ("columns","hidden"):
            items = view[field]
            if not (isinstance(items,list) and all(isinstance(k,str) and k in COLUMNS for k in items)
                    and len(set(items))==len(items)):
                return False
        widths = view["widths"]
        if not (len(view["columns"])==len(COLUMNS) and "title" not in view["hidden"]
                and isinstance(widths,list) and len(widths)==len(COLUMNS)
                and all(type(w) is int and 100<=w<=420 for w in widths)
                and (view["sticky"] is None or view["sticky"] in view["columns"] and view["sticky"] not in view["hidden"])
                and type(view["size"]) is int and view["size"] in (10,20,25,50,100,250)
                and view["spacing"] in ("compact","normal","spacious")
                and valid_order(view["order"]) and valid_filters(view["filters"])):
            return False
    return True
