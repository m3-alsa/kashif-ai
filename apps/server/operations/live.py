"""One read-only ASGI socket per tab, backed by committed job cursors."""
import asyncio
import json
from threading import Lock
from uuid import UUID

from asgiref.sync import sync_to_async
from django.conf import settings
from django.contrib.sessions.models import Session
from django.core.serializers.json import DjangoJSONEncoder
from django.db import DatabaseError, close_old_connections
from django.db.models import F, Sum, Count
from django.http import parse_cookie
from django.utils import timezone

from access.api.inputs import unique_object
from access.mandates import visible
from access.models import ActiveSession
from access.services import Denied, digest
from workflow.interventions import event_frame
from workflow.models import Job, Operation
from workflow.sample import ROOTS, CHILD
from .inbox import Alert, inbox


PROCESS_CONNECTION_LIMIT=64
ACCOUNT_CONNECTION_LIMIT=4
SESSION_CONNECTION_LIMIT=4
CONNECTION_LIFETIME=60*60
IDLE_CONNECTION_LIFETIME=5*60


class ConnectionSlots:
    """Atomically bound persistent polling work within this server process."""

    def __init__(self,process_limit=PROCESS_CONNECTION_LIMIT,account_limit=ACCOUNT_CONNECTION_LIMIT,
                 session_limit=SESSION_CONNECTION_LIMIT):
        self.process_limit=process_limit
        self.account_limit=account_limit
        self.session_limit=session_limit
        self.lock=Lock()
        self.total=0
        self.accounts={}
        self.sessions={}

    def reserve(self,session_id,account_id):
        with self.lock:
            if (self.total>=self.process_limit or
                    self.accounts.get(account_id,0)>=self.account_limit or
                    self.sessions.get(session_id,0)>=self.session_limit):
                return False
            self.total+=1
            self.accounts[account_id]=self.accounts.get(account_id,0)+1
            self.sessions[session_id]=self.sessions.get(session_id,0)+1
            return True

    def release(self,session_id,account_id):
        with self.lock:
            self.total-=1
            for counts,key in ((self.sessions,session_id),(self.accounts,account_id)):
                counts[key]-=1
                if not counts[key]:
                    del counts[key]


CONNECTION_SLOTS=ConnectionSlots()


def key_from(scope):
    """Accept only an exact local origin. No credentials in URLs or forwarded headers."""
    if scope["path"]!="/ws/v1/" or scope.get("query_string"):
        return None
    headers = scope["headers"]
    def one(name):
        values = [v.decode("latin1") for k,v in headers if k==name]
        return values[0] if len(values)==1 else ""
    host = one(b"host")
    scheme = "https" if scope["scheme"]=="wss" else "http"
    local,_,port = host.partition(":")
    if local not in ("127.0.0.1","localhost") or one(b"origin")!=scheme+"://"+host:
        return None
    allowed = ("8012",) if settings.ENVIRONMENT == "demo" else ("4174", "5174", "8011")
    if settings.ENVIRONMENT == "desktop":
        allowed = ("4180",)
    if not port.isdecimal() or (settings.ENVIRONMENT != "test" and port not in allowed):
        return None
    return parse_cookie(one(b"cookie")).get(settings.SESSION_COOKIE_NAME)


def command(text):
    if not text or len(text)>1024:
        raise ValueError
    obj=json.loads(text,object_pairs_hook=unique_object)
    if not isinstance(obj,dict) or obj.keys()!={"type","job_id","period_id","after"}:
        raise ValueError
    if obj["type"] not in ("subscribe","unsubscribe") or type(obj["after"]) is not int or not 0<=obj["after"]<2**53:
        raise ValueError
    for key in ("job_id","period_id"):
        if not isinstance(obj[key],str) or str(UUID(obj[key]))!=obj[key]:
            raise ValueError
    return obj


def session(key):
    now=timezone.now()
    live=ActiveSession.objects.select_related("account").filter(
        key_digest=digest("key",key), expires_at__gt=now, epoch=F("account__session_epoch"),
        account__is_active=True, account__must_change_password=False).first()
    if not live or not Session.objects.filter(pk=key,expire_date__gt=now).exists():
        raise Denied("session_ended")
    return live


def permitted(live, job_id, period):
    case=visible(live.account)
    if live.account.role=="manager":
        if str(live.id)!=period:
            raise Denied("permission_changed")
    else:
        case=case.filter(period=period)
    job=Job.objects.filter(pk=job_id,owner_type__in=(*ROOTS,CHILD,"evidence.read"),engagement_id__in=case).first()
    if not job:
        raise Denied("permission_changed")
    return job


def marker(query):
    return query.aggregate(count=Count("pk"),versions=Sum("version"))


def changes(live):
    actor=live.account
    cases=visible(actor)
    return {"notifications":(marker(inbox(actor)),marker(Alert.objects.all()) if actor.role=="manager" else None),
            "operations":(marker(cases),marker(Operation.objects.filter(engagement__in=cases)))}


def poll(key, streams, previous, request):
    """RabbitMQ runs work. Follow committed rows so reconnects do not depend on broker retention."""
    live=session(key)
    frames=[]
    if request:
        job_id=request["job_id"]
        if request["type"]=="unsubscribe":
            streams.pop(job_id,None)
        else:
            if job_id not in streams and len(streams)>=8:
                raise ValueError
            job=permitted(live,job_id,request["period_id"])
            streams[job_id]=(request["period_id"],job.last_seq)
            frames.append(dict(type="ready",job_id=job_id,through=job.last_seq))
        return previous,frames
    current=changes(live)
    for job_id,(period,after) in streams.items():
        job=permitted(live,job_id,period)
        if job.last_seq<=after:
            continue
        batch=list(job.jobevent_set.filter(sequence__gt=after,sequence__lte=job.last_seq).order_by("sequence")[:33])
        if len(batch)>32 or len(batch)!=job.last_seq-after:
            frames.append(dict(type="ready",job_id=job_id,through=job.last_seq))
        else:
            frames.extend(dict(type="event",event=event_frame(job,item)) for item in batch)
        streams[job_id]=(period,job.last_seq)
    for topic,value in current.items():
        if previous is None or value!=previous[topic]:
            frames.append(dict(type="invalidate",topic=topic))
    return current,frames


@sync_to_async(thread_sensitive=False)
def database(fn,*args):
    try:
        return fn(*args)
    finally:
        close_old_connections()


def recheck(key,job_id,period):
    live=session(key)
    if job_id:
        permitted(live,job_id,period)
    return str(live.id),str(live.account_id)


async def serve(scope,receive,send):
    if (await receive())["type"]!="websocket.connect":
        return
    key=key_from(scope)
    streams={}
    previous=None
    accepted=False
    reserved=None
    async def emit(frame):
        await asyncio.wait_for(send({"type":"websocket.send","text":json.dumps(frame,cls=DjangoJSONEncoder)}),3)
    try:
        if not key:
            raise Denied("session_ended")
        identity=await database(recheck,key,None,None)
        if not CONNECTION_SLOTS.reserve(*identity):
            await send({"type":"websocket.close","code":1013})
            return
        reserved=identity
        await send({"type":"websocket.accept"})
        accepted=True
        request=None
        loop=asyncio.get_running_loop()
        opened_at=loop.time()
        last_request=opened_at
        rate_started=opened_at
        count=0
        while True:
            now=loop.time()
            if (now-opened_at>=CONNECTION_LIFETIME or
                    (not streams and now-last_request>=IDLE_CONNECTION_LIFETIME)):
                await send({"type":"websocket.close","code":1001})
                return
            previous,frames=await database(poll,key,streams,previous,request)
            for frame in frames:
                job_id=frame.get("job_id") or frame.get("event",{}).get("job_id")
                await database(recheck,key,job_id,streams[str(job_id)][0] if job_id else None)
                await emit(frame)
            try:
                msg=await asyncio.wait_for(receive(),1)
            except asyncio.TimeoutError:
                request=None
                continue
            if msg["type"]=="websocket.disconnect":
                return
            if loop.time()-rate_started>=1:
                count,rate_started=0,loop.time()
            count+=1
            if count>24:
                raise ValueError
            request=command(msg.get("text"))
            last_request=loop.time()
    except Denied as denied:
        if accepted:
            await emit(dict(type="revoked",code=denied.code))
        await send({"type":"websocket.close","code":4403})
    except (ValueError,RecursionError):
        await send({"type":"websocket.close","code":4400})
    except (DatabaseError,TimeoutError):
        await send({"type":"websocket.close","code":1013})
    except OSError:
        return
    finally:
        if reserved:
            CONNECTION_SLOTS.release(*reserved)
