"""Synthetic local saved output shared by the I01 and I02 journeys."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from evidence.reader import parse

DATA = (b"host,id,title,risk,discard\n"
        b"a.example,A,Access review,Urgent,hidden-source\n"
        b"b.example,B,Backup review,low,hidden-source\n"
        b"c.example,C,Change review,Urgent,hidden-source\n")
INVALID = DATA+b"d.example,D,Invalid review,Unmapped,hidden-source\n"
OPTIONS = dict(index_rejected="true",tool="Journey Review",address="host",identifier="id",
               name="title",severity="risk",level_high="Urgent")


class JourneyInput(unittest.TestCase):
    def test_exact_transformation_and_rejection(self):
        data = parse("mapped_csv",DATA,OPTIONS)
        self.assertEqual(data["state"],"complete")
        self.assertEqual([r["fields"]["severity"] for r in data["rows"]],["high","low","high"])
        self.assertEqual([r["paths"]["name"] for r in data["rows"]],["record "+str(i)+" / title" for i in (2,3,4)])
        self.assertNotIn("hidden-source",str(data))
        failed = parse("mapped_csv",INVALID,OPTIONS)
        self.assertEqual((failed["state"],failed["rows"]),("failed",[]))
        self.assertEqual(failed["issues"][0]["locator"],"record 5 / risk")
