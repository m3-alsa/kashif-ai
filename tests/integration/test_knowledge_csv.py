"""S29. The importer never evaluates cells or connects to a data source."""
import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from knowledge.csv_preview import inspect_csv, compare_rows


HEADER = "cveID,product,dateAdded,dueDate,vulnerabilityName\r\n"


def sample():
    rows = [f"CVE-2026-{n},Service,2026-01-02,2026-03-01,Review {n}\n" for n in range(1000,1080)]
    return (HEADER + "".join(rows + rows[:15] + ["bad,x,2000-02-31,,bad\n"]*5)).encode("utf-8-sig")


class ImportTests(unittest.TestCase):
    def test_each_row_counted_once(self):
        records = inspect_csv(sample())
        before = {f"CVE-2026-{n}": {"product":"Old"} for n in range(1060,1080)}
        preview = compare_rows(records, before)
        self.assertEqual(Counter(r["disposition"] for r in preview), dict(add=60,update=20,duplicate=15,reject=5))
        self.assertEqual([r["ordinal"] for r in preview],list(range(1,101)))
        self.assertEqual(preview[60]["before"],{"product":"Old"})
        self.assertTrue(all(r["reason"] for r in preview[-5:]))

    def test_conflicts_do_not_choose_an_arbitrary_winner(self):
        source = HEADER + "cve-2026-1000,A,,,A\n CVE-2026-1000 ,B,,,B\nCVE-2026-1001,C,2026-02-31,,C\n"
        result = compare_rows(inspect_csv(source.encode()),{})
        self.assertEqual([r["disposition"] for r in result], ["reject"]*3)

    def test_malformed_files_stop_before_publication(self):
        for raw in (b"", b"cveID,cveID\na,b", b"other\na", b"cveID\n", b"cveID\n\xff",
                    b'cveID,product\n"unterminated', b"cveID\n\0",b"cveID,product\nCVE-2026-1234,x,y"):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                inspect_csv(raw)

    def test_cells_stay_text_and_current_entries_are_duplicates(self):
        raw = 'cveID,product,notes\nCVE-2026-9999,=1+1,"two\nlines"\n'.encode()
        rows = inspect_csv(raw)
        record = compare_rows(rows,{})[0]
        self.assertEqual(record["after"]["product"],"=1+1")
        self.assertEqual(record["after"]["notes"],"two\nlines")
        again = compare_rows(rows,{"CVE-2026-9999":record["after"]})
        self.assertEqual(again[0]["disposition"],"duplicate")


if __name__ == "__main__":
    unittest.main()
