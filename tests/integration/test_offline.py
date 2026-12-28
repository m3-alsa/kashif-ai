"""Check the demo delivery boundary without opening a database or a browser."""
from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/server"))
sys.path.insert(0, str(ROOT / "scripts"))


class DeliveryTests(unittest.TestCase):
    def test_demo_asset_retry_is_limited_to_transient_timeouts_and_checks_every_byte(self):
        from io import BytesIO
        from unittest.mock import Mock
        from urllib.error import URLError
        from local import check_demo_asset

        class Stall(BytesIO):
            def read(self, size):
                raise TimeoutError

        payload = b"demo bytes"
        def verify(opener):
            return check_demo_asset(opener, "http://127.0.0.1:8012", "/favicon.ico", payload)

        for error in (Stall(), URLError(TimeoutError())):
            opener = Mock()
            opener.open.side_effect = [error, BytesIO(payload)]
            verify(opener)
            self.assertEqual(opener.open.call_count, 2)
            opener.open.assert_called_with("http://127.0.0.1:8012/favicon.ico", timeout=5)

        for body in (payload[:-1], payload + b"x", b"wrong data"):
            opener = Mock()
            opener.open.side_effect = [BytesIO(body), BytesIO(payload)]
            with self.assertRaises(RuntimeError):
                verify(opener)
            self.assertEqual(opener.open.call_count, 1)

        opener = Mock()
        opener.open.side_effect = [TimeoutError(), TimeoutError(), BytesIO(payload)]
        with self.assertRaisesRegex(RuntimeError, "/favicon.ico"):
            verify(opener)
        self.assertEqual(opener.open.call_count, 2)

        opener = Mock()
        opener.open.side_effect = [URLError("connection refused"), BytesIO(payload)]
        with self.assertRaises(URLError):
            verify(opener)
        self.assertEqual(opener.open.call_count, 1)

    def test_print_copy_is_in_publication_checkpoint_without_breaking_older_backups(self):
        from operations.checkpoints import statement
        self.assertIn("k_report_pdf",statement())
        self.assertIn("sha256",statement())
        self.assertNotIn("k_report_pdf",statement(has_pdf=False))
        self.assertIn("k_report_version",statement(has_pdf=False))

    def test_demo_web_maps_only_explicit_public_files_and_routes(self):
        from config.demo_web import web_resource
        for path in ("", "composer", "monitor", "integrations/nmap", "sample/engagements/142/findings"):
            self.assertEqual(web_resource(path), "index.html")
        self.assertEqual(web_resource("assets/index-Ab_c-23.js"), "assets/index-Ab_c-23.js")
        for asset in ("design.html", "assets/inter-latin-013.woff2"):
            self.assertEqual(web_resource(asset), asset)
        self.assertIsNone(web_resource("assets/../private.woff2"))
        for path in ("api/v1/missing", "health/unknown", ".local/demo.json", "assets/../logo.png",
                     "assets/foo.js.map", "assets/../../foo.js", r"assets\foo.js", "demo.json", "config/settings.py"):
            self.assertIsNone(web_resource(path), path)

    def test_manifest_rejects_changes_missing_files_and_inserted_code(self):
        from offline import inventory, verify
        with TemporaryDirectory() as temp:
            root = Path(temp)
            code = root / "apps/server/manage.py"
            code.parent.mkdir(parents=True)
            code.write_bytes(b"expected")
            inventory(root)
            verify(root)
            code.write_bytes(b"modified")
            with self.assertRaises(ValueError):
                verify(root)
            code.unlink()
            with self.assertRaises(ValueError):
                verify(root)
            code.write_bytes(b"expected")
            injected = code.with_name("os.py")
            injected.write_bytes(b"extra")
            with self.assertRaises(ValueError):
                verify(root)
            injected.unlink()
            (root / ".local").mkdir()
            (root / ".local/demo.json").write_bytes(b"never bundle this")
            verify(root)
