"""Small local archive tests. No database or user vault is accessed."""
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from hashlib import sha256
from io import BytesIO
import hmac
import json
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"scripts"))
import local
from operations.archive import ArchiveKeys, verify, seal, next_run, material, read_member
from operations.protection import encrypt, decrypt, BLOCK


class LocalArchive(unittest.TestCase):
    keys = ArchiveKeys(b"k"*32, b"legacy")

    def test_stream(self):
        for content in (b"", b"a"*BLOCK, b"b"*(BLOCK+9)):
            with TemporaryDirectory() as root:
                path = Path(root)/"data"
                encrypt(BytesIO(content), path, self.keys.current, "database")
                encrypted = path.read_bytes()
                out = BytesIO()
                decrypt(path, self.keys.current, "database", out)
                self.assertEqual(out.getvalue(), content)
                with self.assertRaises(ValueError):
                    decrypt(path, self.keys.current, "manifest")
                for broken in (encrypted[:-1], encrypted+b"x", encrypted[:7]):
                    path.write_bytes(broken)
                    with self.assertRaises(ValueError):
                        decrypt(path, self.keys.current, "database")

    def test_stream_stops_at_reserved_budget(self):
        class Budget:
            def __init__(self, limit):
                self.limit = limit
                self.used = 0

            def consume(self, size):
                if self.used + size > self.limit:
                    raise OSError("reserved budget exceeded")
                self.used += size

        with TemporaryDirectory() as root:
            path = Path(root)/"bounded"
            budget = Budget(64)
            with self.assertRaises(OSError):
                encrypt(BytesIO(b"x"*BLOCK), path, self.keys.current, "database", budget)
            self.assertLessEqual(path.stat().st_size, budget.limit)

    def test_sealed_files(self):
        with TemporaryDirectory() as root:
            folder = Path(root)
            ref = uuid4()
            dump = encrypt(BytesIO(b"synthetic database"), folder/"database.dump", self.keys.current, "database")
            storage = uuid4()
            item = dict(kind="original",key=str(storage),ref=str(uuid4()))
            path = material(folder,"original",storage)
            path.parent.mkdir()
            item.update(encrypt(BytesIO(b"synthetic file"),path,self.keys.current,"original/"+storage.hex))
            digest = seal(folder,ref,datetime.now(timezone.utc),[item],{},dump,self.keys)
            data = verify(folder,digest,self.keys)
            self.assertEqual(data["database"],sha256(b"synthetic database").hexdigest())
            output = BytesIO()
            read_member(folder,data,self.keys,output,item)
            self.assertEqual(output.getvalue(),b"synthetic file")
            for member in folder.rglob("*"):
                if member.is_file():
                    self.assertNotIn(b"synthetic",member.read_bytes())
                    self.assertNotIn(str(ref).encode(),member.read_bytes())
            with self.assertRaises(ValueError):
                verify(folder,digest,ArchiveKeys(b"z"*32,self.keys.legacy))
            path.write_bytes(path.read_bytes()[:-1])
            with self.assertRaises(ValueError):
                verify(folder,digest,self.keys)

    def test_legacy_read_only(self):
        with TemporaryDirectory() as root:
            folder = Path(root)
            (folder/"database.dump").write_bytes(b"old")
            data = json.dumps(dict(release="kashif-local-1",assets=[],size=3,
                                   database=sha256(b"old").hexdigest())).encode()
            (folder/"manifest.json").write_bytes(data)
            (folder/"manifest.mac").write_bytes(hmac.digest(self.keys.legacy,data,"sha256"))
            digest = sha256(data).hexdigest()
            self.assertEqual(verify(folder,digest,self.keys)["size"],3)
            (folder/"database.dump").write_bytes(b"new")
            with self.assertRaises(ValueError):
                verify(folder,digest,self.keys)

    def test_key_custody(self):
        with TemporaryDirectory() as root, patch.object(local,"ROOT",Path(root)):
            self.assertNotEqual(local.archive_secret("test"),local.archive_secret("test"))
            self.assertFalse((Path(root)/".local").exists())
            original = local.archive_secret("demo")
            self.assertEqual(original,local.archive_secret("demo"))
            key = Path(root)/".local/recovery-keys/demo/archive-v2.key"
            self.assertEqual(key.stat().st_size,32)
            # Losing the key must never silently rotate it on restart.
            key.rename(key.with_suffix(".away"))
            with self.assertRaises(RuntimeError):
                local.archive_secret("demo")

    def test_weekday(self):
        base = datetime(2026,1,5,10,tzinfo=timezone.utc)
        self.assertEqual(next_run(base,"10:00","UTC",1),datetime(2026,1,12,10,tzinfo=timezone.utc))
        self.assertEqual(next_run(base,"14:30","Asia/Riyadh"),datetime(2026,1,5,11,30,tzinfo=timezone.utc))
