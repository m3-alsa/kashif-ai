"""Start a short-lived offline reader with only the bundled program mounted."""
import json
from ipaddress import ip_address
import os
import re
import socket
from pathlib import Path
import subprocess
from uuid import uuid4

from .reader import failure, MAX_ISSUES, MAX_ROWS, TYPES, text, valid_endpoint, port_number, CVE, TRANSPORTS
from . import mapped

IMAGE = "python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016"


def checked(result, source, options=None):
    """Treat container output as untrusted, including field names and locations."""
    rows, issues, state = result["rows"], result["issues"], result["state"]
    if not isinstance(rows, list) or not isinstance(issues, list) or len(rows)>MAX_ROWS[source] or len(issues)>MAX_ISSUES:
        raise ValueError
    if state != ("partial" if rows and issues else "failed" if issues else "complete"):
        raise ValueError
    required = {"host":{"address","status"}, "service":{"address","port","state","protocol"},
                "result":{"template-id","matched-at"}}
    kinds = {"nmap":{"host","service"}, "nuclei":{"result"}, "csv":{"host"}}
    allowed = {"host":set(), "service":{"service","product","release"}, "result":set()}
    if source == "nuclei" and (options is None or options.get("retain_metadata") == "true"):
        allowed["result"] = {"info.name","info.severity","ip","port","transport"}
    for row in rows:
        text(row["locator"])
        keys = row["fields"].keys()
        if source in mapped.MEDIA:
            if (row["kind"]!="result" or state!="complete" or not set((*mapped.REQUIRED,"tool"))<=keys
                    or not keys<=set((*mapped.FIELDS,"tool")) or keys!=row["paths"].keys()
                    or keys!=row["raw"].keys()):
                raise ValueError
            for key in keys:
                text(row["fields"][key])
                text(row["paths"][key])
                if options is not None:
                    if key=="tool":
                        if row["fields"][key]!=options["tool"] or row["raw"][key]!=options["tool"]:
                            raise ValueError
                    elif not options.get(key) or mapped.convert(key,row["raw"][key],options)!=row["fields"][key]:
                        raise ValueError
            continue
        kind = row["kind"]
        if kind not in kinds[source] or keys != row["paths"].keys() or not required[kind] <= keys:
            raise ValueError
        if kind == "result" and not valid_endpoint(text(row["fields"]["matched-at"])):
            raise ValueError
        if "transport" in keys and row["fields"]["transport"] not in TRANSPORTS:
            raise ValueError
        if "ip" in keys:
            ip_address(text(row["fields"]["ip"]))
        if "port" in keys:
            port_number(row["fields"]["port"])
        for key in keys - required[kind] - allowed[kind]:
            if source == "nmap":
                allowed_alias = r"hostname|(?:hostname|address|addrtype)[.][1-9][0-9]{0,6}"
                if re.fullmatch(allowed_alias if kind == "host" else r"cpe[.][1-9][0-9]{0,6}", key):
                    continue
            if (kind == "result" and allowed[kind] and re.fullmatch(r"cve[.][1-9][0-9]{0,6}",key)
                    and CVE.fullmatch(text(row["fields"][key]))):
                continue
            raise ValueError
        for key in keys:
            text(row["fields"][key])
            text(row["paths"][key])
    for issue in issues:
        text(issue["locator"])
        if issue["code"] not in {"invalid_endpoint","missing_host","empty_input","invalid_record","invalid_document","row_limit","size_limit","issue_limit"}:
            raise ValueError
    return result


def run(source, data, options):
    """No host vault, session, Docker socket, or application secrets enter the container."""
    if source not in TYPES:
        return failure("unsupported_reader")
    if os.getenv("KASHIF_ENV") == "desktop":
        # The worker sees only a private socket, never the Docker engine.
        try:
            with socket.socket(socket.AF_UNIX) as client:
                client.settimeout(40)
                client.connect("/ipc/read.sock")
                client.sendall(source.encode()+b"\n"+json.dumps(options).encode()+b"\n"+data)
                client.shutdown(socket.SHUT_WR)
                with client.makefile("rb") as response:
                    result = response.read(16*1024*1024+1)
            if len(result)>16*1024*1024:
                return failure("output_limit")
            return checked(json.loads(result),source,options)
        except TimeoutError:
            return failure("reader_timeout")
        except (OSError, ValueError, TypeError, AttributeError, KeyError, RecursionError):
            return failure("reader_unavailable")
    name = "kashif-reader-" + uuid4().hex
    args = ["docker", "run", "--rm", "--pull=never", "--name", name, "-i",
            "--network=none", "--read-only", "--user=65534:65534", "--cap-drop=ALL",
            "--security-opt=no-new-privileges", "--pids-limit=12", "--memory=192m",
            "--memory-swap=192m", "--cpus=1", "--ulimit=cpu=10:12", "--log-driver=none",
            "--mount", f"type=bind,source={Path(__file__).with_name('reader.py').resolve()},target=/reader.py,readonly",
            "--mount", f"type=bind,source={Path(__file__).with_name('mapped.py').resolve()},target=/mapped.py,readonly",
            "--mount", f"type=bind,source={Path(__file__).with_name('structured.py').resolve()},target=/structured.py,readonly",
            "--mount", f"type=bind,source={Path(__file__).with_name('tabular.py').resolve()},target=/tabular.py,readonly",
            IMAGE.split("@")[1] if os.getenv("KASHIF_ENV") == "demo" else IMAGE, "python", "-I", "-B", "/reader.py", source]
    args[2:2] = ["--mount",f"type=bind,source={Path(__file__).with_name('extensions.py').resolve()},target=/extensions.py,readonly"]
    if source=="mapped_installed":
        for name_part in mapped.extensions.FILES:
            path = mapped.extensions.CATALOG/name_part
            if not path.is_file() or path.is_symlink():
                return failure("reader_unavailable")
            args[2:2] = ["--mount",f"type=bind,source={path},target=/{name_part},readonly"]
    try:
        response = subprocess.run(args, input=json.dumps(options).encode()+b"\n"+data, timeout=40,
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True)
        if len(response.stdout) > 16 * 1024 * 1024:
            return failure("output_limit")
        return checked(json.loads(response.stdout), source, options)
    except subprocess.TimeoutExpired:
        try:
            subprocess.run(["docker", "kill", name], timeout=8, capture_output=True)
        except (OSError, subprocess.SubprocessError):
            pass
        return failure("reader_timeout")
    except (OSError, subprocess.SubprocessError, ValueError, TypeError, AttributeError, KeyError, RecursionError):
        return failure("reader_unavailable")
