"""Pipe archive records between the local Docker CLI and the isolated archive worker."""
from contextlib import contextmanager
import os
import re
import subprocess
from threading import Timer


@contextmanager
def postgres_stream(container, program, *args):
    """Bound memory and runtime without writing the database dump in cleartext."""
    desktop = os.getenv("KASHIF_ENV")=="desktop"
    if program not in {"pg_dump","pg_restore"}:
        raise ValueError("Unexpected archive command")
    export = program=="pg_dump"
    argv = ["docker","exec","-i","--user","postgres",container,program,*args]
    env = {k:v for k,v in os.environ.items() if not k.startswith("KASHIF_")}
    if desktop:
        if container=="desktop" and export:
            env.update(PGHOST="db", PGPASSWORD=os.environ["KASHIF_DB_PASSWORD"])
        elif container=="desktop" and args==("--file=/dev/null",):
            pass
        elif not export and re.fullmatch("lab_[a-f0-9]{32}",container) and args[-2:]==("-d","postgres"):
            env.update(PGHOST="/lab")
            args = (*args[:-1],container)
        else:
            raise ValueError("Unexpected desktop archive target")
        argv = [program,*args]
    elif not re.fullmatch("[0-9a-f]{64}",container):
        raise ValueError("Unexpected archive command")
    with subprocess.Popen(argv,env=env,
                          stdin=subprocess.DEVNULL if export else subprocess.PIPE,
                          stdout=subprocess.PIPE if export else subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL) as process:
        # A blocked read/write must have a deadline too, not only the final wait.
        deadline = Timer(300,process.kill)
        deadline.start()
        try:
            with (process.stdout if export else process.stdin) as stream:
                yield stream
            if process.wait()!=0:
                raise subprocess.CalledProcessError(process.returncode,argv)
        finally:
            deadline.cancel()
            if process.poll() is None:
                process.kill()
