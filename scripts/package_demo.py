"""Build the offline demo from allowlisted source, web assets, locked wheels and immutable images."""
import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

from offline import ROOT, inventory
from demo_inputs import archive
from reader_kit import contents

LOCAL = ROOT / ".local"


def image_ids():
    compose = (ROOT / "infrastructure/compose.yaml").read_text()
    reader = (ROOT / "apps/server/evidence/isolation.py").read_text()
    for service, repo, source in (("broker", "rabbitmq", compose), ("db", "postgres", compose),
                                  ("reader", "python", reader)):
        (digest,) = re.findall(repo + r"(?:[:\w.-]*)@sha256:([0-9a-f]{64})", source)
        yield service, digest


def prepare():
    """Online preparation is explicit and separate from installation on the presentation laptop."""
    if not subprocess.check_output(["docker", "context", "inspect", "--format",
            "{{.Endpoints.docker.Host}}"], text=True).startswith("npipe://"):
        raise RuntimeError("Use Docker Desktop locally")
    if os.getenv("DOCKER_HOST"):
        raise RuntimeError("Do not override the local Docker endpoint")
    uv = ROOT / ".tools/bin/uv.exe"
    subprocess.run([str(uv) if uv.exists() else "uv", "export", "--offline", "--locked", "--no-header",
                    "--no-annotate", "--format", "requirements-txt", "--output-file",
                    str(LOCAL / "offline-req.txt"), "--quiet"], cwd=ROOT, check=True)
    subprocess.run([sys.executable, "-I", "-m", "pip", "--disable-pip-version-check", "--isolated",
                    "download", "--only-binary=:all:", "--require-hashes", "--no-deps",
                    "-r", str(LOCAL / "offline-req.txt"), "-d", str(LOCAL / "locked-wheels")], check=True)
    for _, digest in image_ids():
        subprocess.run(["docker", "image", "save", "-o", str(LOCAL / (digest + ".tar")),
                        "sha256:" + digest], check=True)


def stage(folder):
    def copy(source, relative):
        dest = folder / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        if source.resolve() != source or not source.is_file():
            raise ValueError("Missing or linked input: " + relative)
        shutil.copyfile(source, dest)

    tracked = subprocess.check_output(["git", "ls-files", "apps/server"], cwd=ROOT, text=True)
    # Do not silently omit a new module or copy unrelated untracked code into the delivery.
    modules = {p for p in tracked.splitlines() if p.endswith(".py")}
    source = {p.relative_to(ROOT).as_posix() for p in (ROOT / "apps/server").rglob("*.py")}
    if modules != source or "apps/server/config/demo_web.py" not in modules:
        raise ValueError("Review untracked or missing server modules before packaging: " + str(source ^ modules))
    for path in sorted(modules) + [
            "scripts/local.py", "scripts/offline.py", "docs/api/openapi.json", "packages/reader-contracts.json",
            "packages/reader-example.xlsx",
            "packages/reader-extensions.json", "packages/reader-trust.json",
            "infrastructure/compose.yaml", "infrastructure/compose.persistent.yaml", "uv.lock"]:
        copy(ROOT / path, path)
    web = ROOT / "apps/web/dist"
    for name in ["index.html", "design.html", "logo.png", "mark.png", "favicon.ico"] + [
            "assets/" + p.name for p in (web / "assets").iterdir()
            if re.fullmatch(r"[\w-]+\.(?:js|css|woff2)", p.name)]:
        if (web / name).stat().st_size > 8 * 1024 * 1024:
            raise ValueError("Split oversized UI build output: " + name)
        copy(web / name, "apps/web/dist/" + name)

    copy(LOCAL / "offline-req.txt", "requirements.txt")
    lock = (ROOT / "uv.lock").read_text()
    for wheel in sorted((LOCAL / "locked-wheels").glob("*.whl")):
        digest = hashlib.sha256(wheel.read_bytes()).hexdigest()
        if "sha256:" + digest not in lock:
            raise ValueError("Unrecognized wheel")
        copy(wheel, "wheels/" + wheel.name)
    override = {"services": {}}
    for service, digest in image_ids():
        image = LOCAL / (digest + ".tar")
        with tarfile.open(image) as saved:
            (item,) = json.load(saved.extractfile("index.json"))["manifests"]
            if item["digest"] != "sha256:" + digest or any(
                    tag.get("RepoTags") for tag in json.load(saved.extractfile("manifest.json"))):
                raise ValueError("Expected an untagged, digest-pinned Docker archive")
        if service != "reader":
            override["services"][service] = {"image": "sha256:" + digest}
        copy(image, "images/" + image.name)
    (folder / "infrastructure/compose.offline.yaml").write_text(json.dumps(override), encoding="ascii")
    (folder / "Demo-inputs.zip").write_bytes(archive(demo=True))
    for name, data in contents().items():
        target = folder / "Reader-kit" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    copy(ROOT / "tests/OFFLINE.md", "START-HERE.md")
    copy(ROOT / "tests/ARCHIVES.md", "ARCHIVES.md")
    for action in ("start", "stop"):
        launcher = "@echo off\ncd /d \"%~dp0\"\npython -I -B scripts\\offline.py " + action + "\nif errorlevel 1 pause\n"
        (folder / (action + "-demo.cmd")).write_text(launcher, encoding="ascii", newline="\r\n")
    inventory(folder)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--prepare", action="store_true", help="Fetch locked wheels and export Docker images")
    args = parser.parse_args()
    LOCAL.mkdir(exist_ok=True)
    if args.prepare:
        prepare()
    target = LOCAL / "Kashif-AI-offline.zip"
    with tempfile.TemporaryDirectory(dir=LOCAL) as scratch:
        stage_dir = Path(scratch) / "demo"
        stage(stage_dir)
        temp = Path(scratch) / "output.zip"
        with ZipFile(temp, "w", ZIP_DEFLATED, compresslevel=1) as output:
            for path in sorted(stage_dir.rglob("*")):
                if path.is_file():
                    output.write(path, path.relative_to(scratch))
        temp.replace(target)
    with target.open("rb") as handle:
        print(target.name, hashlib.file_digest(handle, "sha256").hexdigest())
