"""Single-flight, networkless parser. Its only shared directory holds a Unix socket."""
import os
from pathlib import Path
import re
import resource
import socket
import subprocess
import sys

ENDPOINT = Path("/ipc/read.sock")
MAX_INPUT = 16 * 1024 * 1024 + 32768
MAX_OUTPUT = 16 * 1024 * 1024


def limits():
    resource.setrlimit(resource.RLIMIT_CPU, (10, 12))


def handle(conn):
    conn.settimeout(10)
    with conn.makefile("rb") as stream:
        source = stream.readline(64)
        if not re.fullmatch(rb"[a-z0-9_]+\n", source):
            return
        data = stream.read(MAX_INPUT+1)
    if len(data) > MAX_INPUT:
        return
    result = subprocess.run([sys.executable,"-I","-B","/reader.py",source.strip().decode()],
                            input=data, timeout=30, preexec_fn=limits, env={},
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True)
    if len(result.stdout) <= MAX_OUTPUT:
        conn.sendall(result.stdout)


if __name__=="__main__":
    os.umask(0o077)
    ENDPOINT.unlink(missing_ok=True)
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(str(ENDPOINT))
        server.listen(8)
        while True:
            client, _ = server.accept()
            with client:
                try:
                    handle(client)
                except (OSError, subprocess.SubprocessError):
                    pass
