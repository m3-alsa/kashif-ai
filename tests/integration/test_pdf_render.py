"""P06. Synthetic OOXML only. Optional pypdf provides independent text verification."""
import base64
from io import BytesIO
from pathlib import Path
import re
import struct
import subprocess
import sys
import unicodedata
import unittest
from unittest.mock import patch
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from reviews import pdf_render
from reviews.document import legacy
from reviews.word import AR_RELEASE, RELEASE, render, verify
from word_probe import sample


def picture():
    def chunk(tag, raw):
        return struct.pack(">I", len(raw)) + tag + raw + struct.pack(">I", zlib.crc32(tag + raw))

    header = struct.pack(">IIBBBBB", 180, 48, 8, 2, 0, 0, 0)
    pixels = b"".join(b"\x00" + b"\x08\x74\x75" * i + b"\xc2\xe8\xeb" * (180-i)
                      for i in range(96, 144))
    image = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(pixels))
             + chunk(b"IEND", b""))
    return "data:image/png;base64," + base64.b64encode(image).decode()


def fixture(release):
    data = sample()
    doc = legacy("frozen")
    doc["sections"][1:1] = [
        dict(id="toc", kind="contents"),
        dict(id="grid", kind="table", title="Comparison", rows=[["Asset", "Status"], ["E09", "Checked"]]),
        dict(id="pic", kind="image", title="Figure", image=picture(), receipt_id="r1"),
        dict(id="rich", kind="text", text="<script> & مراجعة", italic=True, underline=True)]
    doc["style"] = dict(font="Arial", margin_mm=20, page_numbers=True,
                        header="ReviewOffice", footer="Restricted", watermark="DRAFT")
    data.update(template_release=release, document=doc)
    word = render(data)
    verify(word, data)
    return word


class PdfRender(unittest.TestCase):
    def test_invalid_package_and_failed_process_never_return_a_document(self):
        with patch.object(pdf_render, "_browser", return_value="browser"), \
                patch.object(subprocess, "run") as run:
            for value in (b"", b"%PDF-1.7", b"PK\x03\x04"):
                with self.assertRaises(pdf_render.RenderFailure):
                    pdf_render.render_pdf(value)
            run.assert_not_called()
            source = render(sample())
            for error in (FileNotFoundError(), subprocess.TimeoutExpired("browser", 5),
                          subprocess.CalledProcessError(1, "browser")):
                run.side_effect = error
                with self.assertRaises(pdf_render.RenderFailure):
                    pdf_render.render_pdf(source)
            self.assertTrue(run.call_args.kwargs["timeout"])
            self.assertFalse(any(key.startswith(("KASHIF_","PG","DJANGO_"))
                                 for key in run.call_args.kwargs["env"]))
            command = run.call_args.args[0]
            self.assertFalse(any("--no-sandbox" in item for item in command))
            profile = next(arg.split("=", 1)[1] for arg in command if arg.startswith("--user-data-dir="))
            self.assertFalse(Path(profile).exists())

    def test_oversized_and_truncated_outputs_are_refused(self):
        source = render(sample())

        def fake_browser(command, **kwargs):
            path = next(arg.split("=", 1)[1] for arg in command if arg.startswith("--print-to-pdf="))
            with Path(path).open("wb") as file:
                file.write(b"%PDF-1.7 /Type /Page /Font")
                if oversized:
                    file.seek(16 * 1024 * 1024)
                    file.write(b"%%EOF")

        with patch.object(pdf_render, "_browser", return_value="browser"), \
                patch.object(subprocess, "run", side_effect=fake_browser):
            for oversized in (True, False):
                with self.assertRaises(pdf_render.RenderFailure):
                    pdf_render.render_pdf(source)

    def test_rtl_table_image_and_text_are_local_and_inert(self):
        html = pdf_render._html(fixture(AR_RELEASE))
        for marker in ("&lt;script&gt;", "مراجعة", "dir=\"rtl\"", "data:image/png;base64,",
                       pdf_render._css_string("ReviewOffice"), pdf_render._css_string("Restricted"),
                       "DRAFT", "counter(page)", "F-085",
                       "E09-EV-003", "<thead>", "Checked", 'href="#sec', "default-src 'none'"):
            self.assertIn(marker, html)
        self.assertNotIn("<script>", html)

    def test_bilingual_print(self):
        try:
            pdf_render._browser()
        except pdf_render.RenderFailure:
            self.skipTest("Local Chromium is absent")
        for release in (AR_RELEASE, RELEASE):
            with self.subTest(release=release):
                pdf = pdf_render.render_pdf(fixture(release))
                self.assertGreater(len(re.findall(rb"/Type\s*/Page\b", pdf)), 5)
                self.assertIn(b"/Image", pdf)
                self.assertIn(b"/Link", pdf)
                self.assertNotIn(b"file://", pdf)
                self.assertNotIn(b"/URI", pdf)
                self.check_contents(pdf, release)

    def check_contents(self, pdf, release):
        try:
            from pypdf import PdfReader
        except ImportError:
            return
        reader = PdfReader(BytesIO(pdf))
        pages = reader.pages
        self.assertEqual(len(reader.named_destinations), 7)
        for target in reader.named_destinations.values():
            self.assertGreater(reader.get_destination_page_number(target), 1)
        texts = [page.extract_text() for page in pages]
        for number, page in enumerate(texts, 1):
            self.assertIn("ReviewOffice", page)
            self.assertIn(f"Restricted {number} / {len(texts)}", page)
            self.assertIn("DRAFT", page)
        value = re.sub(r"\s", "", "".join(texts))
        for i in range(1, 86):
            self.assertIn(f"F-{i:03d}", value)
        for label in ("Comparison", "Checked", "Figure", "E09-EV-003", "CedarTrading"):
            self.assertIn(label, value)
        # PDF fonts can map contextual forms to Arabic presentation characters.
        contents = unicodedata.normalize("NFKC", texts[1]).replace("ھ", "ه")
        self.assertIn("الفهرس" if release == AR_RELEASE else "Contents", contents)
