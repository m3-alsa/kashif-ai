"""Stateless, short-lived export receipts. Rebuild from authorized facts on every download."""
from hashlib import sha256
import json
from urllib.parse import parse_qsl

from django.core import signing
from django.http import HttpResponse
from django.utils.http import content_disposition_header

from access.api.inputs import identifier, json_body
from access.mandates import found, require, visible
from access.services import Denied, digest
from .export_files import HEADINGS, TYPES, make_file
from .paging import ordering
from .queries import candidates, finding_view
from .view_settings import valid_filters, valid_order


def matches(item, level, focus):
    if level and item["severity"]!=level:
        return False
    if focus=="pending":
        return item["verdict"]=="pending"
    if focus=="urgent":
        return item["priority"] in (1,2)
    if focus=="needs-priority":
        return item["verdict"]=="confirmed" and item["priority"] is None
    if focus=="needs-review":
        return item["severity"] in ("critical","high") and item["verdict"]=="pending"
    return not focus


def export(request,live,pk,download):
    case=found(visible(request.actor),pk=pk)
    request.target=case
    period=identifier(request,"X-Period-ID")
    if period!=getattr(case,"period",live.pk):
        raise Denied("forbidden")
    key=identifier(request,"Idempotency-Key")
    data=json_body(request)
    token=data.pop("ticket",None) if download else None
    require(data.keys()=={"format","columns","order","filters","mask","snapshot"},"format")
    fmt,columns,mask=data["format"],data["columns"],data["mask"]
    require(isinstance(fmt,str) and fmt in TYPES and isinstance(columns,list) and 0<len(columns)<=len(HEADINGS)
            and all(isinstance(c,str) and c in HEADINGS for c in columns)
            and len(set(columns))==len(columns),"columns")
    require(valid_filters(data["filters"]) and valid_order(data["order"]),"filters")
    require(isinstance(mask,str) and 0<len(mask)<=10000 and "1" in mask and set(mask)<={"0","1"},"mask")
    require(isinstance(data["snapshot"],str) and len(data["snapshot"])==64,"snapshot")
    intent=digest("export",json.dumps([live.pk,period,case.pk,key,data],sort_keys=True,default=str))
    if download:
        try:
            if not isinstance(token,str) or len(token)>2048:
                raise ValueError
            expected=signing.loads(token,salt=intent,max_age=300)
        except (ValueError,signing.BadSignature):
            raise Denied("stale_preview",409) from None
    filters=dict(parse_qsl(data["filters"]))
    level,focus=filters.pop("severity",None),filters.pop("focus",None)
    # The mask selects positions in the same ordered register used by the severity cards.
    # A change in membership, versions or order invalidates it before any cells are produced.
    rows,_=candidates(case,filters)
    ordered=list(rows.order_by(*ordering(data["order"]))[:len(mask)+1])
    snapshot=sha256("\n".join(f"{row.pk}:{row.version}" for row in ordered).encode()).hexdigest()
    if len(ordered)!=len(mask) or snapshot!=data["snapshot"]:
        raise Denied("stale_preview",409)
    selected=[finding_view(row) for bit,row in zip(mask,ordered) if bit=="1"]
    if not all(matches(row,level,focus) for row in selected):
        raise Denied("stale_preview",409)
    try:
        result=make_file(fmt,columns,selected)
    except ValueError:
        raise Denied("invalid",422,field="columns") from None
    checksum=sha256(result).hexdigest()
    # The authorization window can expire while a large workbook is being written.
    checked=found(visible(request.actor),pk=pk)
    if period!=getattr(checked,"period",live.pk):
        raise Denied("forbidden")
    request.audit_reason=f"{fmt}_{len(selected)}_{checksum}"
    if not download:
        return dict(ticket=signing.dumps(checksum,salt=intent),digest=checksum,count=len(selected))
    if expected!=checksum:
        raise Denied("stale_preview",409)
    response=HttpResponse(result,content_type=TYPES[fmt])
    response["Content-Disposition"]=content_disposition_header(True,"findings."+fmt)
    response["Cache-Control"]="no-store"
    response["X-Content-Type-Options"]="nosniff"
    return response
