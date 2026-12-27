"""Exercise the exact export boundary on 10k synthetic rows without using a database or vault."""
import json
import os
from pathlib import Path
import secrets
import sys
from hashlib import sha256
from time import perf_counter
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
os.environ.update(DJANGO_SETTINGS_MODULE="config.settings",KASHIF_ENV="test",KASHIF_SECRET_KEY=secrets.token_hex(48),
                  KASHIF_DB_ROLE="runtime",KASHIF_DB_PORT="65535",KASHIF_DB_PASSWORD=secrets.token_hex(24))
import django
django.setup()
from django.test import RequestFactory
from findings import export_api
from access.services import Denied


def main():
    actor=SimpleNamespace(pk=uuid4())
    live=SimpleNamespace(pk=uuid4())
    case=SimpleNamespace(pk=uuid4(),period=uuid4())
    headers={"X-Period-ID":str(case.period),"Idempotency-Key":str(uuid4())}
    records=[SimpleNamespace(pk=uuid4(),version=1,source="مثال",title=f"Item {i}",severity="high") for i in range(10000)]
    items=SimpleNamespace(order_by=lambda *keys:records)
    snapshot=sha256("\n".join(f"{r.pk}:{r.version}" for r in records).encode()).hexdigest()
    spec=dict(columns=["title","source"],mask="1"*len(records),order="severity",filters="severity=high",snapshot=snapshot)

    def send(data,download=False,session=live):
        request=RequestFactory().post("/",data=json.dumps(data),content_type="application/json",headers=headers)
        request.actor=actor
        return export_api.export(request,session,case.pk,download)

    with patch.object(export_api,"visible",return_value=None),patch.object(export_api,"found",return_value=case),\
         patch.object(export_api,"candidates",return_value=(items,None)),patch.object(export_api,"finding_view",side_effect=vars):
        for fmt in ("csv","xlsx"):
            data=dict(spec,format=fmt)
            start=perf_counter()
            receipt=send(data)
            assert receipt["count"]==10000
            intent=dict(data,ticket=receipt["ticket"])
            response=send(intent,True)
            assert sha256(response.content).hexdigest()==receipt["digest"]
            print(fmt,len(response.content),"bytes, 10,000 records, preparation and download",round(perf_counter()-start,2),"s")
            for change,session in [({"columns":["source"]},live),({},SimpleNamespace(pk=uuid4())),({"mask":"0"+"1"*9999},live)]:
                try:
                    send(dict(intent,**change),True,session)
                except Denied as exc:
                    assert exc.status==409
                else:
                    raise AssertionError("modified download")
            records[0].version+=1
            try:
                send(intent,True)
            except Denied as exc:
                assert exc.status==409
            else:
                raise AssertionError("stale row")
            records[0].version-=1


if __name__=="__main__":
    main()
