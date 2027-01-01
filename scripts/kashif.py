#!/usr/bin/env python3
"""Submit a saved file to the local Kashif desktop. No browser session is used."""
import argparse
import getpass
from hashlib import sha256
from http.client import HTTPConnection, HTTPException
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import re
import stat
import sys
from tempfile import NamedTemporaryFile
import time
from uuid import UUID, uuid4
import warnings


LIMIT = 16 * 1024 * 1024
FORMATS = {"nmap-xml": ".xml", "nuclei-jsonl": ".jsonl"}
EXIT = {"uploaded": 5, "copying": 5, "reading": 5, "complete": 0, "partial": 3, "failed": 2}
COUNTS = ("unique", "repeated", "context", "rejected")


class Problem(Exception):
    def __init__(self, code, status=2):
        self.code, self.status = code, status


def credential(args, action, token=None):
    # Optional. Never fall back to configurable or plaintext keyring backends.
    try:
        if sys.platform == "win32":
            from keyring.backends.Windows import WinVaultKeyring as Backend
        elif sys.platform == "darwin":
            from keyring.backends.macOS import Keyring as Backend
        elif sys.platform == "linux":
            from keyring.backends.SecretService import Keyring as Backend
        else:
            raise ImportError
        store = Backend()
        key = ("Kashif CLI", f"127.0.0.1:{args.port}")
        if action == "forget":
            return store.delete_password(*key)
        if action == "save":
            return store.set_password(*key, token)
        return store.get_password(*key)
    except Exception:
        raise Problem("keyring_unavailable") from None


def secret(args):
    if args.stored:
        token = credential(args, "load")
    elif args.token_stdin:
        token = sys.stdin.readline(4097).strip()
    else:
        with warnings.catch_warnings():
            # getpass can otherwise silently fall back to echoed input.
            warnings.simplefilter("error", getpass.GetPassWarning)
            try:
                token = getpass.getpass("Kashif import token: ").strip()
            except (getpass.GetPassWarning, EOFError):
                raise Problem("token_required", 4) from None
    if not token or not re.fullmatch(r"[!-~]{1,4096}", token):
        raise Problem("token_required", 4)
    return token


def reason(value):
    if value is not None and not re.fullmatch(r"[a-z][a-z0-9_]{0,63}", value):
        raise Problem("invalid_response", 5)
    return value


def unique_fields(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Duplicate field")
    return data


class LocalAPI:
    """Direct loopback connection, no redirects, proxy settings or shared cookies."""

    def __init__(self, port, token, *, timeout=30, limit=65536):
        self.timeout, self.limit = timeout, limit
        self.port = port
        self.headers = {"Origin": f"http://127.0.0.1:{port}"}
        csrf = self.request("auth/csrf")
        self.headers.update({"Authorization": "Bearer " + token, "X-CSRFToken": csrf["csrf_token"]})

    def request(self, path, body=None, **headers):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=self.timeout)
        try:
            conn.request("GET" if body is None else "POST", "/api/v1/" + path, body, self.headers | headers)
            response = conn.getresponse()
            if 300 <= response.status < 400:
                raise Problem("redirect_refused")
            if response.status in (401, 403):
                raise Problem("forbidden", 4)
            if response.status >= 500 or response.status in (408, 429):
                raise Problem("unavailable", 5)
            raw = response.read(self.limit + 1)
            if len(raw) > self.limit:
                raise Problem("invalid_response", 5)
            data = json.loads(raw, object_pairs_hook=unique_fields)
            if response.status != 200:
                code = reason(data["code"])
                raise Problem(code, 5 if code == "pending" else 2)
            if path == "auth/csrf":
                # Desktop sets Secure even on loopback. Retain only this fresh CSRF cookie.
                cookies = SimpleCookie(response.getheader("Set-Cookie", ""))
                name, = [key for key in cookies if re.fullmatch(r"kashif_\w+_csrf", key)]
                self.headers["Cookie"] = f"{name}={cookies[name].coded_value}"
            return data
        finally:
            conn.close()


def load_file(path, source):
    if path.startswith(("//", "\\\\")) or "://" in path:
        raise Problem("invalid_file")
    file = Path(path)
    try:
        if file.suffix.lower() != FORMATS[source] or not stat.S_ISREG(file.lstat().st_mode):
            raise Problem("invalid_file")
        flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_NOFOLLOW", 0)
        with os.fdopen(os.open(file, flags), "rb") as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                raise Problem("invalid_file")
            data = stream.read(LIMIT + 1)
        if not data or len(data) > LIMIT or re.search(r'[\x00-\x1f"\\]', file.name):
            raise Problem("invalid_file")
        return file.name, data
    except OSError:
        raise Problem("invalid_file") from None


def upload(api, path, meta, name, data):
    boundary = uuid4().hex
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
            'Content-Type: application/octet-stream\r\n\r\n').encode() + data + f"\r\n--{boundary}--\r\n".encode()
    return api.request(path + "/upload", body, **{
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "X-Expected-Version": str(meta["version"]), "X-Batch-ID": meta["batch_id"],
        "X-Import-Format": meta["format"], "X-Duplicate-Policy": meta["duplicate"]})


def save(path, meta):
    # A crash leaves either the preceding checkpoint or the next one, never a half-written file.
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as temp:
        json.dump(meta, temp)
        temp.flush()
        os.fsync(temp.fileno())
    os.replace(temp.name, path)


def project(data, operation):
    if data["schema_version"] != 1 or data["operation_id"] != operation or data["state"] not in EXIT:
        raise Problem("invalid_response", 5)
    counts = data.get("outcome")
    if counts is not None:
        counts = {key: counts[key] for key in COUNTS}
        if any(type(n) is not int or n < 0 for n in counts.values()):
            raise Problem("invalid_response", 5)
    ids = {key: str(UUID(data[key])) if data.get(key) else None for key in ("receipt_id", "reading_id")}
    return dict(state=data["state"], **ids, reason_code=reason(data.get("reason_code")), outcome=counts)


def execute(args, result):
    if args.command == "forget":
        credential(args, "forget")
        result["state"] = "forgotten"
        return 0
    operation = result["operation_id"]
    route = "imports/" + operation
    if args.command == "status":
        api = LocalAPI(args.port, secret(args))
        result.update(project(api.request(route), operation))
        return EXIT[result["state"]]

    name, data = load_file(args.file, args.format)
    token = secret(args)
    api = LocalAPI(args.port, token)
    scope = api.request("imports/scope")
    if scope["batch_id"] != str(args.batch) or scope["format"] != args.format:
        raise Problem("forbidden", 4)
    if args.remember:
        credential(args, "save", token)
    checkpoint = Path.home() / ".kashif" / "imports" / (operation + ".json")
    intent = dict(operation_id=operation, grant_id=scope["grant_id"], batch_id=str(args.batch),
                  format=args.format, port=args.port, sha256=sha256(data).hexdigest(),
                  name_sha256=sha256(name.encode()).hexdigest())
    if args.operation:
        try:
            meta = json.loads(checkpoint.read_text())
        except (OSError, ValueError):
            raise Problem("checkpoint_unavailable") from None
        if any(meta.get(k) != v for k, v in intent.items()):
            raise Problem("key_conflict")
        if args.duplicate and args.duplicate != meta["duplicate"]:
            if meta["state"] != "duplicate_receipt":
                raise Problem("key_conflict")
            meta.update(duplicate=args.duplicate, state="unconfirmed")
            save(checkpoint, meta)
        step = "status"
    else:
        meta = dict(**intent, version=scope["version"], duplicate=args.duplicate or "ask", state="unconfirmed")
        save(checkpoint, meta)
        step = "upload"

    deadline = time.monotonic() + args.wait
    while True:
        try:
            if step == "status":
                reply = api.request(route)
            elif step == "upload":
                reply = upload(api, route, meta, name, data)
            else:
                reply = api.request(route + "/advance", b"{}", **{"Content-Type": "application/json"})
            result.update(project(reply, operation))
            meta.update({key: result[key] for key in ("receipt_id", "reading_id", "state")})
            save(checkpoint, meta)
            if EXIT[result["state"]] != 5:
                return EXIT[result["state"]]
            step = "advance"
        except Problem as exc:
            if step == "status" and exc.code == "not_found" and meta["state"] == "unconfirmed":
                # Lost upload reply. Reuse the original version even if the batch has moved on.
                step = "upload"
                continue
            if step == "upload" and exc.code == "duplicate_receipt":
                meta["state"] = exc.code
                save(checkpoint, meta)
            if exc.code != "pending":
                raise
        time.sleep(min(0.5, max(0, deadline - time.monotonic())))
        if time.monotonic() >= deadline:
            raise Problem("pending", 5)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Problem("invalid_arguments")


def parse(argv):
    parser = Parser(prog="kashif", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("import", "status", "forget"):
        cmd = commands.add_parser(name, allow_abbrev=False)
        cmd.add_argument("--port", type=int, default=4180)
        cmd.add_argument("--json", action="store_true")
        if name == "forget":
            continue
        cmd.add_argument("--operation", type=UUID, required=name == "status", help="Resume or check an operation")
        token = cmd.add_mutually_exclusive_group()
        token.add_argument("--token-stdin", action="store_true")
        token.add_argument("--stored", action="store_true", help="Use the OS keyring")
        if name == "import":
            cmd.add_argument("file")
            cmd.add_argument("--batch", type=UUID, required=True)
            cmd.add_argument("--format", choices=FORMATS, required=True)
            cmd.add_argument("--remember", action="store_true", help="Save this grant in the OS keyring")
            cmd.add_argument("--duplicate", choices=("ask", "reuse", "new"), help="Default: ask")
            cmd.add_argument("--wait", type=int, default=60, help="Polling budget in seconds (0–3600)")
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535 or not 0 <= getattr(args, "wait", 0) <= 3600:
        raise Problem("invalid_arguments")
    return args


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    result = dict(schema_version=1, operation_id=None, receipt_id=None, reading_id=None,
                  state="failed", outcome=None, reason_code=None)
    try:
        args = parse(argv)
        if args.command != "forget":
            result["operation_id"] = str(args.operation or uuid4())
        code = execute(args, result)
    except Problem as exc:
        result["reason_code"], code = exc.code, exc.status
    except (OSError, HTTPException, KeyboardInterrupt):
        result["reason_code"], code = "unavailable", 5
    except (ValueError, TypeError, AttributeError, KeyError):
        result["reason_code"], code = "invalid_response", 5
    if "--json" in argv:
        print(json.dumps(result))
    else:
        print(" ".join(f"{k}={v}" for k, v in result.items() if v is not None and k != "schema_version"))
        if result["reason_code"] == "duplicate_receipt":
            print("Repeat with --operation ID and --duplicate reuse for the previous receipt "
                  "or --duplicate new for a new observation.")
    return code


if __name__ == "__main__":
    sys.exit(main())
