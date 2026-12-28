"""No credentials or customer files. Exercise the byte boundary on a private test root."""
from hashlib import sha256
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from evidence.vault import CapacityError, MIN_ALLOCATION, Vault, classify


class VaultTests(unittest.TestCase):
    def test_obstructed_directory_is_charged_and_copy_write_still_fails(self):
        with TemporaryDirectory() as folder:
            vault = Vault(Path(folder))
            (Path(folder)/"working").touch()
            self.assertEqual(vault.used_bytes(), MIN_ALLOCATION)
            with self.assertRaises(OSError):
                vault.put("working",uuid4(),b"demo")

    def test_copy_tampering_never_changes_source(self):
        with TemporaryDirectory() as folder:
            vault = Vault(Path(folder))
            data = b'{"sample":1}\n'
            expected = sha256(data).hexdigest()
            original, copy = uuid4(), uuid4()
            vault.put("original", original, data)
            vault.put("working", copy, data)
            with self.assertRaises(FileExistsError):
                vault.put("original", original, b"new")
            vault.path("working", copy).write_bytes(data.replace(b"1", b"2"))
            self.assertIsNone(vault.inspect("working", copy, expected)[2])
            self.assertEqual(vault.inspect("working", copy, expected)[0], "mismatch")
            self.assertEqual(vault.inspect("original", original, expected)[2], data)
            self.assertEqual(vault.inspect("original", uuid4(), expected)[0], "missing")
            self.assertEqual(set(vault.keys("original")), {original})

    def test_reject_wrong_type_and_unsafe_input(self):
        self.assertEqual(classify("a.xml", b"<nmaprun/>"), "application/xml")
        self.assertEqual(classify("a.csv", b"x,y\n1,2\n"), "text/csv")
        self.assertEqual(classify("a.jsonl", b'{"ok":true}\n'), "application/x-ndjson")
        self.assertEqual(classify("a.json", b'[{"title":"A"}]'), "application/json")
        with self.assertRaises(ValueError):
            classify("profile.json", b'{"input_spec":{},"package_digest":"abc","defaults":[]}')
        with self.assertRaises(ValueError):
            classify("ambiguous.json", b'{"title":"A","title":"B"}')
        for name, data in [("../a.csv",b"x,y"),("x.xml", b"<!DOCTYPE x><x/>"),
                           ("a.jsonl",b"[]"),("x.xml",b"<broken>"),("a.csv",b"\x00"),
                           ("a.jsonl",b""),("a.exe",b"a,b")]:
            with self.assertRaises(ValueError):
                classify(name, data)

    def test_capacity_is_rejected_before_file_creation(self):
        with TemporaryDirectory() as folder:
            data = b'{"sample":1}\n'
            vault = Vault(Path(folder), max_bytes=MIN_ALLOCATION, min_free_bytes=4)
            vault.put("original", uuid4(), data)
            rejected = uuid4()
            with self.assertRaises(CapacityError):
                vault.put("original", rejected, b"x")
            self.assertFalse(vault.path("original", rejected).exists())

            free_space = SimpleNamespace(free=4)
            with patch("evidence.vault.shutil.disk_usage", return_value=free_space):
                with self.assertRaises(CapacityError):
                    Vault(Path(folder), min_free_bytes=4).put("working", uuid4(), b"x")
