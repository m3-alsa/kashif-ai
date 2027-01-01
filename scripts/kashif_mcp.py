"""Local MCP stdio adapter. Only two fixed, numeric summary resources are exposed."""
from dataclasses import dataclass, field
import json
import os
import re
import sys
from threading import Event, Lock, Thread
from uuid import uuid4

from kashif import LocalAPI, unique_fields


PROTOCOLS = {"2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"}
RESOURCES = {"outcome": "Reading outcome", "findings": "Findings by severity and verdict"}
URIS = {f"kashif://summary/{key}": key for key in RESOURCES}
FRAME_LIMIT = 8192
OUTCOME = {"unique", "repeated", "context", "rejected"}
FINDINGS = {
    "severity": {"critical", "high", "medium", "low", "info", "unknown"},
    "verdict": {"pending", "potential", "confirmed", "false_positive", "inconclusive"},
}


def counts(data, keys):
    return (isinstance(data, dict) and set(data) == keys
            and all(type(n) is int and 0 <= n <= 2**53 - 1 for n in data.values()))


def validate(reply, event, resource):
    """Fail closed before serializing any data supplied by the local API."""
    if not isinstance(reply, dict) or set(reply) != {"mode", "resources", "withheld", "data"}:
        raise ValueError
    resources, data = reply["resources"], reply["data"]
    if (reply["mode"] not in ("probe", "active") or type(reply["withheld"]) is not bool
            or not isinstance(resources, list) or not resources or len(set(resources)) != len(resources)
            or not set(resources) <= RESOURCES.keys() or resource and resource not in resources):
        raise ValueError
    if event != "read":
        valid = not reply["withheld"] and data is None
    elif reply["withheld"]:
        valid = data is None
    elif resource == "outcome":
        valid = counts(data, OUTCOME)
    else:
        valid = (isinstance(data, dict) and data.keys() == FINDINGS.keys()
                 and all(counts(data[key], fields) for key, fields in FINDINGS.items())
                 and sum(data["severity"].values()) == sum(data["verdict"].values()))
    if not valid:
        raise ValueError
    return reply


def identity(params):
    info, protocol = params["clientInfo"], params["protocolVersion"]
    if (set(params) - {"clientInfo", "protocolVersion", "capabilities"}
            or not isinstance(params.get("capabilities"), dict)
            or set(info) - {"name", "version", "title", "description", "icons", "websiteUrl"}
            or info["name"] not in ("LM Studio", "lmstudio", "lm-studio")
            or len(info["version"]) > 32
            or not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", info["version"])
            or protocol not in PROTOCOLS):
        raise ValueError
    return dict(host=info["name"], host_version=info["version"], protocol=protocol)


@dataclass
class Read:
    rpc_id: str | int
    uri: str
    request_id: str = field(default_factory=lambda: str(uuid4()))
    cancelled: Event = field(default_factory=Event)


class Session:
    def __init__(self, api, sink):
        self.api, self.sink = api, sink
        self.host = self.pending = self.worker = None
        self.ready = False
        self.probe_reads = 0
        self.allowed = []
        self.lock = Lock()
        self.output_lock = Lock()

    def bridge(self, event, read=None):
        resource = URIS[read.uri] if read else None
        body = dict(self.host, event=event, resource=resource,
                    request_id=read.request_id if read else str(uuid4()))
        reply = self.api.request("mcp/bridge", json.dumps(body).encode(), **{"Content-Type": "application/json"})
        return validate(reply, event, resource)

    def send(self, uid, result=None, error=-32602):
        reply = dict(jsonrpc="2.0", id=uid)
        if result is None:
            reply["error"] = dict(code=error, message="Request unavailable")
        else:
            reply["result"] = result
        with self.output_lock:
            self.sink.write(json.dumps(reply).encode() + b"\n")
            self.sink.flush()

    def read(self, task):
        # Never hold the output lock during HTTP. The input thread remains free to
        # cancel this request even while the server is calculating its summary.
        result = None
        try:
            reply = self.bridge("read", task)
            if reply["mode"] == "probe" and self.probe_reads == 1:
                task.cancelled.wait(4)
            if not task.cancelled.is_set() and self.bridge("confirm", task)["mode"] == reply["mode"]:
                data = {"withheld": True} if reply["withheld"] else reply["data"]
                result = dict(contents=[dict(uri=task.uri, mimeType="application/json", text=json.dumps(data))])
                if reply["mode"] == "probe":
                    self.probe_reads += 1
        except Exception:
            # Never place upstream diagnostics, credentials or response text on stdio.
            pass
        with self.lock:
            self.pending = None
            if not task.cancelled.is_set():
                try:
                    self.send(task.rpc_id, result, -32001)
                except OSError:
                    pass

    def cancel(self, uid):
        with self.lock:
            task = self.pending
            if not task or task.rpc_id != uid or type(task.rpc_id) is not type(uid) or task.cancelled.is_set():
                return
            task.cancelled.set()
        try:
            self.bridge("cancel", task)
        except Exception:
            pass  # Local delivery is suppressed even if the server is unreachable.

    def dispatch(self, request):
        if (not isinstance(request, dict) or request.get("jsonrpc") != "2.0"
                or not isinstance(request.get("method"), str)
                or set(request) - {"id", "jsonrpc", "method", "params"}):
            return self.send(None, error=-32600)
        method, params = request["method"], request.get("params", {})
        if not isinstance(params, dict) or not isinstance(params.pop("_meta", {}), dict):
            if "id" in request:
                self.send(None, error=-32602)
            return
        if "id" not in request:
            if method == "notifications/initialized" and self.host and not params:
                self.ready = True
            if method == "notifications/cancelled" and not set(params) - {"requestId", "reason"}:
                self.cancel(params.get("requestId"))
            return
        uid = request["id"]
        if not ((type(uid) is int and abs(uid) < 2**53) or (isinstance(uid, str) and len(uid) <= 128)):
            return self.send(None, error=-32600)
        with self.lock:
            if method == "ping" and not params:
                return self.send(uid, {})
            if method == "initialize" and not self.host:
                try:
                    self.host = identity(params)
                except (KeyError, ValueError, TypeError):
                    return self.send(uid)
                return self.send(uid, dict(protocolVersion=self.host["protocol"], capabilities={"resources": {}},
                                           serverInfo=dict(name="kashif", version="1.0.0")))
            if not self.ready or self.pending:
                return self.send(uid, error=-32002)
            if method == "resources/list" and not params:
                self.allowed = []
                try:
                    self.allowed = self.bridge("list")["resources"]
                except Exception:
                    return self.send(uid, error=-32001)
                rows = [dict(uri=uri, name=RESOURCES[key], mimeType="application/json")
                        for uri, key in URIS.items() if key in self.allowed]
                return self.send(uid, dict(resources=rows))
            if method == "resources/read":
                uri = params.get("uri")
                if set(params) != {"uri"} or not isinstance(uri, str) or URIS.get(uri) not in self.allowed:
                    return self.send(uid)
                self.pending = Read(uid, uri)
                self.worker = Thread(target=self.read, args=(self.pending,), daemon=True)
                self.worker.start()
                return
            self.send(uid, error=-32601)


def serve(api, source, sink):
    session = Session(api, sink)
    while frame := source.readline(FRAME_LIMIT + 1):
        try:
            if len(frame) > FRAME_LIMIT:
                while frame and not frame.endswith(b"\n"):
                    frame = source.readline(FRAME_LIMIT + 1)
                raise ValueError
            request = json.loads(frame.decode("utf-8"), object_pairs_hook=unique_fields)
        except (ValueError, RecursionError):
            with session.lock:
                session.send(None, error=-32700)
            continue
        session.dispatch(request)
    if session.worker:
        session.worker.join(10)


def main():
    token = os.environ.pop("KASHIF_MCP_TOKEN", "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        return 2
    try:
        serve(LocalAPI(4180, token, timeout=3, limit=4096), sys.stdin.buffer, sys.stdout.buffer)
    except Exception:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
