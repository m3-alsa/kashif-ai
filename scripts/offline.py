"""Self-contained Windows demo installer. Uses only stdlib until the locked environment is built."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "SHA256SUMS.json"


def hashes(root):
    """Do not include generated machine state in the transport manifest."""
    result = {}
    for base, folders, files in os.walk(root):
        directory = Path(base)
        for folder in list(folders):
            path = directory / folder
            if path.is_symlink() or path.is_junction():
                raise ValueError("Linked directory in package")
            if directory == root and folder in {".local", ".venv"}:
                folders.remove(folder)
        for filename in sorted(files):
            file = directory / filename
            if file.is_symlink() or not file.is_file():
                raise ValueError("Invalid package entry")
            key = file.relative_to(root).as_posix()
            if key != MANIFEST:
                with file.open("rb") as handle:
                    result[key] = hashlib.file_digest(handle, "sha256").hexdigest()
    return result


def inventory(root):
    """Called by the packager only. Authenticity requires the independently shared ZIP hash."""
    (root / MANIFEST).write_text(json.dumps(hashes(root), sort_keys=True, indent=2), encoding="ascii")


def verify(root):
    manifest = root / MANIFEST
    if manifest.is_symlink() or not manifest.is_file():
        raise ValueError("Missing delivery manifest")
    expected = json.loads(manifest.read_text(encoding="ascii"))
    if not expected or expected != hashes(root):
        raise ValueError("Delivery changed. Extract the verified ZIP again in a new folder.")


def docker(*args):
    return subprocess.check_output(["docker", *args], cwd=ROOT, text=True).strip()


def provision_images():
    """Only import missing immutable image archives. Do not retag or pull anything."""
    if os.getenv("DOCKER_HOST") or not docker("context", "inspect", "--format",
            "{{.Endpoints.docker.Host}}").startswith("npipe://"):
        raise RuntimeError("Start Docker Desktop on a local Windows pipe.")
    if docker("info", "--format", "{{.OSType}}/{{.Architecture}}") not in ("linux/x86_64", "linux/amd64"):
        raise RuntimeError("Linux x86-64 containers required")
    for path in sorted((ROOT / "images").glob("*.tar")):
        if not re.fullmatch(r"[a-f0-9]{64}", path.stem):
            raise ValueError("Invalid archive name")
        identity = "sha256:" + path.stem
        present = subprocess.run(["docker", "image", "inspect", identity], capture_output=True)
        if present.returncode:
            docker("image", "load", "--input", str(path))
        if docker("image", "inspect", "--format", "{{.Id}}", identity) != identity:
            raise RuntimeError("Image mismatch. Check Docker Desktop's containerd image store.")


def install():
    """Install from the verified wheelhouse only. Never use a global environment or package mirror."""
    if platform.system() != "Windows" or sys.version_info[:2] != (3, 12) or sys.maxsize <= 2**32:
        raise RuntimeError("Use Windows x64 and Python 3.12 x64")
    provision_images()
    target = ROOT / ".venv"
    venv.EnvBuilder(with_pip=True).create(target)
    python = target / "Scripts/python.exe"
    command = [str(python), "-I", "-B", "-m", "pip", "--isolated", "--disable-pip-version-check",
               "--no-cache-dir"]
    env = dict(os.environ, PIP_CONFIG_FILE=os.devnull)
    subprocess.run([*command, "install", "--no-index", "--only-binary=:all:", "--require-hashes",
                    "--find-links", "wheels", "-r", "requirements.txt"], cwd=ROOT, env=env, check=True)
    subprocess.run([*command, "check"], cwd=ROOT, env=env, check=True)
    (target / "installed").write_text("ready", encoding="ascii")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("verify", "install", "start", "stop"))
    action = parser.parse_args().action
    verify(ROOT)
    print("Delivery checksums OK", flush=True)
    if action == "install" or (action == "start" and not (ROOT / ".venv/installed").is_file()):
        install()
    if action in ("start", "stop"):
        try:
            subprocess.run([str(ROOT / ".venv/Scripts/python.exe"), "-I", "-B", "scripts/local.py", "demo",
                            "launch" if action == "start" else "stop"], cwd=ROOT, check=True)
        except KeyboardInterrupt:
            # The foreground console and its child supervisor both receive Ctrl+C on Windows.
            if action != "start":
                raise
            print("Demo console interrupted. Run stop-demo.cmd to stop the database and broker.")
