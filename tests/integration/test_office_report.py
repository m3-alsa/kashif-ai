"""Labels in Office reports must not merge unrelated asset candidates."""
from copy import deepcopy
from io import BytesIO
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import unittest

from word_probe import sample, render, W


class OfficeReportTest(unittest.TestCase):
    def test_single_finding_with_repeated_host_labels(self):
        data = sample()
        data["items"] = data["items"][:1]
        scope = data["overview"]
        scope.update(findings=1, assets=2,
                     operations=[{"source": "Office", "state": "completed"},
                                 {"source": "Branch", "state": "failed", "reason": "Incomplete file"}],
                     inventory=[{"id": key, "name": "office.example.test", "services": []}
                                for key in ("office", "other")])
        original = deepcopy(data)
        with ZipFile(BytesIO(render(data))) as doc:
            xml = ET.fromstring(doc.read("word/document.xml"))
        text = " ".join(xml.itertext())
        self.assertIn("1 unique finding   /   1 occurrence   /   1 evidence file", text)
        self.assertNotIn("No reason recorded", text)
        self.assertIn("Incomplete file", text)
        self.assertEqual(text.count("A01 · office.example.test"), 2)
        self.assertEqual(text.count("A02 · office.example.test"), 1)
        self.assertEqual(original, data)
