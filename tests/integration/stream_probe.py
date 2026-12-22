"""Exercise the ASGI protocol against a saved session and real job, including handoff."""
import json
from asgiref.sync import async_to_sync
from asgiref.testing import ApplicationCommunicator
from django.conf import settings
from config.asgi import application
from access_probe import api, check


def check_stream(client, path, period):
    task=next(r for r in api(client,path+"/tasks",period=period)["items"] if r["state"]!="draft")
    run=api(client,"tasks/"+task["id"]+"/monitor",period=period)
    cookie=client.cookies[settings.SESSION_COOKIE_NAME].OutputString().split(";")[0].encode()

    async def run_socket(stale=False, bad_origin=False):
        origin=b"http://localhost:4174" if bad_origin else b"http://127.0.0.1:4174"
        socket=ApplicationCommunicator(application,dict(type="websocket",scheme="ws",path="/ws/v1/",
            headers=[(b"host",b"127.0.0.1:4174"),(b"origin",origin),(b"cookie",cookie)]))
        await socket.send_input({"type":"websocket.connect"})
        start=await socket.receive_output(timeout=10)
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
    async_to_sync(run_socket)(bad_origin=True)
    async_to_sync(run_socket)()
    return lambda: async_to_sync(run_socket)(stale=True)
