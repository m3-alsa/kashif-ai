"""Install exactly the wheel versions and hashes in this project's Python lock."""
import tomllib
from pathlib import Path

for package in tomllib.loads(Path("uv.lock").read_text("utf8"))["package"]:
    if package["name"] in ("kashif-ai", "tzdata"):
        continue  # virtual project root and Windows-only timezone provider
    hashes = " ".join("--hash=" + wheel["hash"] for wheel in package["wheels"])
    print(package["name"] + "==" + package["version"], hashes)
