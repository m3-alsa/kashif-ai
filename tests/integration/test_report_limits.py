"""Report budgets must stop accumulated evidence before OOXML expansion."""
from copy import deepcopy
from unittest.mock import patch
import unittest

from word_probe import sample
from reviews.report_limits import (
    MAX_CITATIONS,
    MAX_OCCURRENCES,
    MAX_TEXT_BYTES,
    ReportLimitError,
    validate_report_data,
)
from reviews.word import document, render


class ReportLimitTest(unittest.TestCase):
    def test_legitimate_bilingual_report_stays_within_budget(self):
        data = sample()
        self.assertEqual(validate_report_data(data).occurrences, len(data["items"]))
        self.assertTrue(render(dict(data, template_release="assessment-ar-1")).startswith(b"PK"))

    def test_occurrence_limit_precedes_xml_construction(self):
        data = sample()
        original = data["items"][0]
        data["items"] = [dict(deepcopy(original), id=str(index))
                         for index in range(MAX_OCCURRENCES + 1)]
        with patch("reviews.word.ET.Element") as element:
            with self.assertRaisesRegex(ReportLimitError, "occurrences"):
                render(data)
        element.assert_not_called()

    def test_citation_and_text_limits_are_independent(self):
        citation_heavy = sample()
        citation = citation_heavy["items"][0]["evidence"][0]
        citation_heavy["items"] = [dict(deepcopy(citation_heavy["items"][0]),
            evidence=[deepcopy(citation) for _ in range(MAX_CITATIONS + 1)])]
        with self.assertRaisesRegex(ReportLimitError, "citations"):
            validate_report_data(citation_heavy)

        text_heavy = sample()
        text_heavy["text"] = "x" * (MAX_TEXT_BYTES + 1)
        with self.assertRaisesRegex(ReportLimitError, "text bytes"):
            validate_report_data(text_heavy)

    def test_running_node_limit_stops_tree_growth(self):
        with patch("reviews.word.MAX_XML_NODES", 1):
            with self.assertRaisesRegex(ReportLimitError, "XML nodes"):
                document(sample())

    def test_reviewer_sections_share_the_word_budget(self):
        from reviews.word import node
        def section(body, *args):
            for _ in range(10000):
                node(body, "p")
            return node(body, "sectPr")
        with patch("reviews.word.MAX_XML_NODES", 10000), patch(
                "reviews.structured_word.compose", side_effect=section):
            with self.assertRaisesRegex(ReportLimitError, "XML nodes"):
                document(dict(sample(), document={}))


if __name__ == "__main__":
    unittest.main()
