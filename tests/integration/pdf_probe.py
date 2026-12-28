"""Use only synthetic data in the isolated acceptance database."""
from hashlib import sha256
from uuid import uuid4

from dictionary_probe import api, check
from reviews.models import ReportPdf


def exercise(reviewer, analyst, period, analyst_period, root, edition):
    path = root+"/pdf"
    key = uuid4()
    body = dict(version_id=edition["id"],sha256=edition["sha256"])
    api(analyst,path,body,403,period=analyst_period,key=uuid4())
    api(reviewer,path,dict(body,sha256="0"*64),409,period=period,key=uuid4())
    first = api(reviewer,path,body,period=period,key=key)
    for request_key in (key,uuid4()):
        check(first==api(reviewer,path,body,period=period,key=request_key),"PDF was regenerated")
    check(first["word_sha256"]==body["sha256"] and first["sha256"]!=body["sha256"],"PDF edition mismatch")
    check(ReportPdf.objects.filter(edition_id=edition["id"]).count()==1,"duplicate PDF")
    url = "/api/v1/"+path+"?version_id="+edition["id"]+"&sha256="
    def download(actor, scope, digest):
        return actor.get(url+digest,secure=True,headers={"X-Period-ID":scope})
    check(download(analyst,analyst_period,first["sha256"]).status_code==403,"analyst PDF leak")
    check(download(reviewer,period,body["sha256"]).status_code==409,"wrong PDF digest accepted")
    response = download(reviewer,period,first["sha256"])
    check(response.status_code==200 and "no-store" in response["Cache-Control"] and
          response["Content-Type"]=="application/pdf" and response.content.startswith(b"%PDF-") and
          len(response.content)==first["bytes"] and sha256(response.content).hexdigest()==first["sha256"],
          "unverified PDF")
    print("P06: edition pin, PDF reuse, independent digest and access checks OK",flush=True)


def retired(reviewer,period,edition):
    pdf = ReportPdf.objects.get(edition=edition)
    check(pdf.content is None,"superseded PDF contents retained")
    url = f"/api/v1/reports/{edition.report_id}/pdf?version_id={edition.pk}&sha256={pdf.sha256}"
    check(reviewer.get(url,secure=True,headers={"X-Period-ID":period}).status_code==404,"retired PDF exposed")
