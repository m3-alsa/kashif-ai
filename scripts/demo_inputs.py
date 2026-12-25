"""Build a reproducible, self-contained kit. Never open the database or user directories."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from reader_kit import contents as reader_files

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests/fixtures"
FILES = {
    "inventory.xml":"d07-1-inventory.xml",
    "window-1.jsonl":"d07-2-a.jsonl",
    "window-1-support.jsonl":"d07-2-support.jsonl",
    "window-2.jsonl":"d07-2-b.jsonl",
    "review.jsonl":"d08-1-e07.jsonl",
    "partial.jsonl":"d06-3-partial.jsonl",
}


def archive(*, demo=False):
    """Use deliberately synthetic KEV keys so test data is easy to identify."""
    header = "cveID,product,dateAdded,dueDate,vulnerabilityName\r\n"
    rows = [f"CVE-2099-{i},Demo Office,2026-01-02,2026-03-01,Synthetic review {i}\r\n"
            for i in range(1000,1080)]
    baseline = "".join(rows[60:]).replace("Demo Office","Demo Legacy")
    changes = "".join(rows+rows[:15]+["bad,Demo,2026-02-31,,Invalid example\r\n"]*5)
    kit = {"START-HERE.md":(ROOT/"tests/DEMO.md").read_bytes(),
           "manager/01-baseline.csv":(header+baseline).encode("utf-8-sig"),
           "manager/02-changes.csv":(header+changes).encode("utf-8-sig"),
           "manager/03-rejected.csv":b"product,dateAdded\r\nExample,2026-02-01\r\n",
           "followup/partial-repair.jsonl":b'{"sample":"DEMO ONLY","change":"CH-17","status":"requested","scope":"partial"}\n',
           "followup/repair.jsonl":b'{"sample":"DEMO ONLY","change":"CH-17","status":"verified","record":"Account owner and approval date confirmed by the office administrator."}\n',
           "followup/risk-approval.jsonl":b'{"sample":"DEMO ONLY","record":"Board acknowledgement for a temporary exception","reference":"BOARD-17"}\n',
           "reviewer/example.txt":b"Summary\nThis exercise covers a synthetic office inventory. "
               b"Unverified records require manual follow-up.\n\nRecommendation\n"
               b"Confirm the account owner and document the approval date.\n"}
    if demo:
        kit["START-HERE.md"] = kit["START-HERE.md"].replace(b"127.0.0.1:4174", b"127.0.0.1:8012")
    kit.update({path: data for path, data in reader_files().items() if path.startswith("profiles/")})
    for name,fixture in FILES.items():
        kit["analyst/"+name] = (FIXTURES/fixture).read_bytes().replace(b"\r\n",b"\n")
    kit["SHA256SUMS.txt"] = "".join(f"{sha256(data).hexdigest()}  {name}\n"
                                     for name,data in kit.items()).encode()
    output = BytesIO()
    with ZipFile(output,"w") as package:
        for name,data in kit.items():
            entry = ZipInfo(name)
            entry.create_system = 3
            package.writestr(entry,data,compress_type=ZIP_DEFLATED)
    return output.getvalue()


if __name__=="__main__":
    destination = ROOT/".local/Kashif-AI-demo-inputs.zip"
    destination.parent.mkdir(exist_ok=True)
    data = archive()
    destination.write_bytes(data)
    print(destination.name,len(data),sha256(data).hexdigest())
