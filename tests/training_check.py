"""Exercise production parsing and finding identity without a database."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/server"))
from findings.training import exercise

for name, counts in (("normalize", (12,12,0)), ("deduplicate", (60,48,0)), ("partial", (10,8,2))):
    result = exercise(name)
    assert tuple(len(result[k]) for k in ("records","items","issues")) == counts
    assert result == exercise(name)
    assert all(r["asset_name"].endswith(".example") and r["severity"].islower() for r in result["items"])
    assert len({r["finding_id"] for r in result["records"]}) == counts[1]
    assert result["records"][0]["raw"] != result["records"][0]["normalized"]
print("PASS normalization, exact duplicates, distinct locations and partial inputs")
