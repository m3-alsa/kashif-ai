"""Export offline task inputs and editable profiles without touching the database."""
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]


def contents():
    profiles = json.loads((ROOT/"packages/reader-contracts.json").read_text("utf-8"))
    files = {"START-HERE.md": (ROOT/"tests/READER-KIT.md").read_bytes()}
    for source, profile in profiles.items():
        for option in profile["defaults"]:
            if option["key"] == "missing_fields":
                option["value"] = "reject"
            if option["key"] == "invalid_lines":
                option["value"] = "partial_review"
        files[f"profiles/{source}.json"] = json.dumps(profile, indent=2).encode()
    fixtures = ROOT/"tests/fixtures"
    inventory = (fixtures/"d07-1-inventory.xml").read_bytes().replace(b"\r\n", b"\n")
    for name in ("services.xml","services.jsonl"):
        files["inputs/"+name] = (fixtures/name).read_bytes().replace(b"\r\n", b"\n")
    files["inputs/office.xml"] = inventory
    files["inputs/branch.xml"] = inventory.replace(b"192.0.2.", b"198.51.100.")
    for name, fixture in (("office", "d08-1-e07"), ("first", "d07-2-a"),
                          ("second", "d07-2-b"), ("support", "d07-2-support")):
        files[f"inputs/{name}.jsonl"] = (fixtures/f"{fixture}.jsonl").read_bytes().replace(b"\r\n", b"\n")
    files["SHA256SUMS.txt"] = "".join(f"{sha256(raw).hexdigest()}  {path}\n"
                                     for path, raw in files.items()).encode()
    return files


if __name__ == "__main__":
    destination = ROOT/".local/reader-kit"
    destination.mkdir(parents=True, exist_ok=True)
    with ZipFile(ROOT/".local/Kashif-AI-reader-kit.zip", "w") as kit:
        for name, data in contents().items():
            path = destination/name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(data)
            kit.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    print(destination)
