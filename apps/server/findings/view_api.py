"""Views are owner-specific preferences with optimistic concurrency and assignment isolation."""
from access import services
from access.api.inputs import identifier, json_body, number
from access.mandates import found, require, visible
from access.models import ViewPreference
from .view_settings import valid_views


def preferences(request,live,pk):
    actor=request.actor
    case=found(visible(actor),pk=pk)
    period=getattr(case,"period",live.pk)
    if identifier(request,"X-Period-ID")!=period:
        raise services.Denied("forbidden")
    # Managers see the same desk across sessions. An assignment change starts a fresh desk for staff.
    view_key="findings."+case.pk.hex+("."+case.period.hex if hasattr(case,"period") else "")
    owned=ViewPreference.objects.filter(account=actor,view_key=view_key)
    request.target=case
    if request.method=="GET":
        row=owned.first()
        return dict(**row.layout,version=row.version) if row else dict(views=[],version=0)
    raw=request.headers.get("X-Expected-Version","")
    version=0 if raw=="0" else number(raw,9007199254740991)
    key=identifier(request,"Idempotency-Key")
    data=json_body(request)
    require(isinstance(data,dict) and data.keys()=={"views"} and valid_views(data["views"]),"views")

    def write():
        row=owned.select_for_update().first()
        if row is None:
            if version:
                raise services.Denied("version_conflict",409)
            return ViewPreference.objects.create(account=actor,view_key=view_key,layout=data)
        services.require_version(row,version)
        row.layout=data
        row.version+=1
        row.save(update_fields=["layout","version"])
        return row

    result=services.recorded_write(request,live,"saveFindingViews",key,version,data,ViewPreference,write)
    if isinstance(result,services.Denied):
        return result
    if result.account_id!=actor.pk or result.view_key!=view_key:
        raise services.Denied("forbidden")
    request.target=result
    return dict(**result.layout,version=result.version)
