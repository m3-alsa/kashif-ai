"""Documented role and version requirements for reader proposals."""
import json
from pathlib import Path
import unittest


class ProposalContract(unittest.TestCase):
    def test_review_is_manager_only_and_versioned(self):
        api=json.loads((Path(__file__).resolve().parents[2]/"docs/api/openapi.json").read_text("utf8"))
        review=api["paths"]["/reader-proposals/{id}/review"]["post"]
        self.assertEqual(review["x-roles"],["manager"])
        self.assertEqual(review["x-version-source"],"k_reader_proposal")
        create=api["paths"]["/engagements/{id}/reader-proposals"]["post"]
        self.assertEqual(create["x-roles"],["analyst"])
        draft=api["components"]["schemas"]["ReaderProposalInput"]
        self.assertEqual(set(draft["properties"]),{"source","settings","submit"})
        self.assertFalse(draft["additionalProperties"])
