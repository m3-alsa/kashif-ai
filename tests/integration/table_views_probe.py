"""Per-user, per-assignment views. Never save a row selection with the layout."""
from uuid import uuid4
from dictionary_probe import api, check


def exercise(analyst,reviewer,other,case,period):
    endpoint=case+"/finding-views"
    def get(person,**kwargs):
        return api(person,endpoint,**kwargs)
    theirs=api(reviewer,case)["period_id"]
    initial={"version":0,"views":[]}
    check(get(analyst,period=period)==initial,"views not empty")
    api(analyst,endpoint,period=theirs,expected=403)
    get(other,period=period,expected=404)
    view=dict(name="Desk",size=250,spacing="compact",columns=["title","asset_name","severity","source","verdict","last_seen"],
              hidden=["asset_name"],widths=[260,190,120,130,150,160],sticky="severity",
              order="severity,-source",filters="verdict=pending&q=sample")
    def save(views,status=200,version=0,key=None):
        return api(analyst,endpoint,dict(views=views),status,period=period,version=version,key=key or uuid4(),method="put")
    key=uuid4()
    first=save([view],key=key)
    check(first==dict(version=1,views=[view]) and first==save([view],key=key),"view replay")
    check(get(reviewer,period=theirs)==initial,"cross-account view exposure")
    save([view],409)
    for bad in (dict(size=200),dict(size=True),dict(widths=[0]*6),dict(hidden=["title"]),dict(order="title,title"),
                dict(filters="period=foo"),dict(sticky="asset_name"),dict(selected=["record"]),dict(columns=["title"]*6)):
        save([dict(view,**bad)],422,1)
    save([view,view],422,1)
    check(get(analyst,period=period)==first,"refused update changed view")
    second=save([view,dict(view,name="Second")],version=1)
    check(second["version"]==2 and len(second["views"])==2,"named view missing")
    print("T04: typed layouts, selection exclusion, account isolation, replay and stale save OK",flush=True)
