"""Exercise the ASGI protocol against a saved session and real job, including handoff."""
import json
from asgiref.sync import async_to_sync
from asgiref.testing import ApplicationCommunicator
from django.conf import settings
from config.asgi import application
from access_probe import api, check
from operations.live import ACCOUNT_CONNECTION_LIMIT, ConnectionSlots


def check_slot_accounting():
    slots=ConnectionSlots(process_limit=3,account_limit=2,session_limit=1)
    check(slots.reserve("session-1","account-1"),"first session slot rejected")
    check(not slots.reserve("session-1","account-1"),"session socket limit bypassed")
    check(slots.reserve("session-2","account-1"),"second account slot rejected")
    check(not slots.reserve("session-3","account-1"),"account socket limit bypassed")
    check(slots.reserve("session-3","account-2"),"process slot rejected too early")
    check(not slots.reserve("session-4","account-3"),"process socket limit bypassed")
    slots.release("session-1","account-1")
    check(slots.reserve("session-4","account-3"),"released socket slot not reused")


def check_stream(client, path, period):
    check_slot_accounting()
    task=next(r for r in api(client,path+"/tasks",period=period)["items"] if r["state"]!="draft")
    run=api(client,"tasks/"+task["id"]+"/monitor",period=period)
    cookie=client.cookies[settings.SESSION_COOKIE_NAME].OutputString().split(";")[0].encode()

    async def connect(origin=b"http://127.0.0.1:4174"):
        socket=ApplicationCommunicator(application,dict(type="websocket",scheme="ws",path="/ws/v1/",
            headers=[(b"host",b"127.0.0.1:4174"),(b"origin",origin),(b"cookie",cookie)]))
        await socket.send_input({"type":"websocket.connect"})
        return socket,await socket.receive_output(timeout=10)

    async def run_socket(stale=False, bad_origin=False):
        origin=b"http://localhost:4174" if bad_origin else b"http://127.0.0.1:4174"
        socket,start=await connect(origin)
        if bad_origin:
            check(start["type"]=="websocket.close","wrong origin accepted")
            return
        check(start["type"]=="websocket.accept","missing session")
        frame=dict(type="subscribe",period_id=period,job_id=run["job_id"],after=0)
        await socket.send_input({"type":"websocket.receive","text":json.dumps(frame)})
        while True:
            msg=await socket.receive_output(timeout=10)
            body=json.loads(msg["text"])
            if body["type"]!="invalidate":
                break
        if stale:
            check(body==dict(type="revoked",code="permission_changed"),"old period sent data")
        else:
            check(body==dict(type="ready",job_id=run["job_id"],through=run["last_seq"]),"wrong watermark")
            await socket.send_input({"type":"websocket.receive","text":json.dumps(body)})
            check((await socket.receive_output(timeout=10))["code"]==4400,"server-only frame accepted")
        await socket.wait(timeout=5)

    async def check_admission():
        sockets=[]
        try:
            for _ in range(ACCOUNT_CONNECTION_LIMIT):
                socket,start=await connect()
                check(start["type"]=="websocket.accept","allowed account socket rejected")
                sockets.append(socket)
            excess,start=await connect()
            check(start=={"type":"websocket.close","code":1013},"excess socket accepted")
            await excess.wait(timeout=5)
            released=sockets.pop()
            await released.send_input({"type":"websocket.disconnect","code":1000})
            await released.wait(timeout=5)
            replacement,start=await connect()
            check(start["type"]=="websocket.accept","released admission slot not reused")
            sockets.append(replacement)
        finally:
            for socket in sockets:
                await socket.send_input({"type":"websocket.disconnect","code":1000})
                await socket.wait(timeout=5)

    async_to_sync(run_socket)(bad_origin=True)
    async_to_sync(check_admission)()
    async_to_sync(run_socket)()
    return lambda: async_to_sync(run_socket)(stale=True)
