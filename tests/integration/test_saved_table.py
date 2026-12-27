from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from findings.view_settings import valid_views


class Views(unittest.TestCase):
    def test_only_typed_layouts_are_persistent(self):
        view=dict(name="عرض",size=250,spacing="compact",columns=["title","severity","verdict","source","asset_name","last_seen"],
                  widths=[250,120,110,110,140,160],hidden=["asset_name"],sticky="title",filters="q=review&severity=critical",order="-title,verdict")
        self.assertTrue(valid_views([view]))
        self.assertTrue(valid_views([]))
        self.assertFalse(valid_views([view,view]))
        for bad in (dict(size=True),dict(size=15),dict(widths=[]),dict(hidden=["title"]),dict(order="-title,title"),
                    dict(sticky="asset_name"),dict(columns=["title"]*6),dict(name=" "),dict(filters="case=other"),
                    dict(filters="q=a&q=b"),dict(filters="verdict=other"),dict(rows=["A"]),dict(filters="severity="),
                    dict(order=["severity"]),dict(filters="q=%00"),dict(widths=[{},1]),dict(hidden=[{}])):
            with self.subTest(bad=bad):
                self.assertFalse(valid_views([dict(view,**bad)]))
