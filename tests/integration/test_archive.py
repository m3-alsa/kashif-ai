"""Small local archive tests. No database or user vault is accessed."""
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from operations.archive import verify, seal, next_run


class LocalArchive(unittest.TestCase):
    def test_sealed_files(self):
        with TemporaryDirectory() as root:
            folder = Path(root)
            key = b"test-only"
            raw = folder/"database.dump"
            raw.write_bytes(b"synthetic database")
            manifest = seal(folder,uuid4(),datetime.now(timezone.utc),[],{},key)
            verify(folder,manifest,key)
            with self.assertRaises(ValueError):
                verify(folder,manifest,b"wrong deployment")
            raw.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                verify(folder,manifest,key)

    def test_weekday(self):
        base = datetime(2026,1,5,10,tzinfo=timezone.utc)
        self.assertEqual(next_run(base,"10:00","UTC",1),datetime(2026,1,12,10,tzinfo=timezone.utc))
        self.assertEqual(next_run(base,"14:30","Asia/Riyadh"),datetime(2026,1,5,11,30,tzinfo=timezone.utc))
