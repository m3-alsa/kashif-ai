"""Use only the disposable broker outage created by the recovery rehearsal."""
from uuid import uuid4
from dictionary_probe import api, check, connection, identity


def exercise():
    with connection.cursor() as cur:
        cur.execute("SELECT current_database(),current_user")
        check(cur.fetchone()==("kashif_test","kashif_test_runtime"),"wrong database")
    manager, session = identity("manager")
    member, period = identity("reviewer")
    api(member,"alerts",expected=403)
    alert = api(manager,"alerts")["items"][0]
    route = "alerts/"+alert["id"]+"/ack"
    cycle = alert["cycle"]
    api(member,route,dict(cycle=cycle),403,period=period,key=uuid4(),version=1)
    api(manager,route,dict(cycle=cycle+1),409,period=session,key=uuid4(),version=1)
    key = uuid4()
    def ack():
        return api(manager,route,dict(cycle=cycle),period=session,key=key,version=1)
    result = ack()
    check(ack()==result and result["acknowledged_at"] and not result["resolved_at"],"ack resolved incident")
    print("D05.2: broker outage, role, stale cycle and acknowledgement replay OK",flush=True)


def handoff(analyst,other):
    session = api(analyst,"auth/session")["period_id"]
    notice = api(analyst,"notifications")["items"][0]
    path = "notifications/"+notice["id"]+"/read"
    key = uuid4()
    def mark(status=200):
        return api(analyst,path,dict(read=True),status,period=session,version=notice["version"],key=key)
    result = mark()
    check(result["read_at"] and result==mark(),"duplicate read")
    api(other,path,dict(read=True),404,period=api(other,"auth/session")["period_id"],version=1,key=uuid4())
    def stale():
        check(not any(n["id"]==notice["id"] for n in api(analyst,"notifications")["items"]),"old delivery")
        mark(404)
    return stale


if __name__=="__main__":
    exercise()
