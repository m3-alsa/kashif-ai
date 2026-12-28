"""Section-level changes do not retain purged body fields from retired editions."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from reviews.report_changes import changes


class ReportComparison(unittest.TestCase):
    def test_distinguishes_changed_presentation_and_content(self):
        before = dict(text="private",recommendations=[],document=dict(sections=[
            dict(kind="summary",id="secret"),dict(kind="text",id="row",text="hidden")]))
        after = dict(text="amended",recommendations=[],document=dict(style=dict(size=11),sections=[
            dict(kind="cover",id="front"),dict(kind="summary",id="secret")]))
        result = changes(before,after)
        self.assertEqual({(item["kind"],item["state"]) for item in result},
            {("summary","changed"),("cover","added"),("text","removed"),("style","changed")})
        self.assertTrue(all(set(item)=={"kind","state","position"} for item in result))
        self.assertNotIn("secret",str(result))
        self.assertNotIn("private",str(result))
        self.assertEqual(changes(before,before),[])

    def test_legacy_edition_and_reordered_sections(self):
        old = dict(text="summary",recommendations=[])
        updated = dict(old,recommendations=[{"body":"private"}])
        self.assertEqual(changes(old,updated),[dict(kind="recommendations",position=5,state="changed")])
        sections = [dict(kind="summary",id="s"),dict(kind="cover",id="c")]
        a = dict(old,document={"sections":sections})
        b = dict(old,document={"sections":list(reversed(sections))})
        self.assertEqual([item["state"] for item in changes(a,b)],["moved","moved"])
