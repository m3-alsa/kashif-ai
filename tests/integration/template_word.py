"""Feed the browser's synthetic editor payload to the production DOCX renderer."""
import json
import sys
from io import BytesIO
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from word_probe import W, render, sample, verify


def check(editor):
    data = sample()
    data["items"] = data["items"][:25]
    data["overview"].update(findings=19, occurrences=25)
    for index, item in enumerate(data["items"]):
        item["id"] = f"item-{index}"
        item["values"]["finding_id"] = str(index % 19)
        item["title"] = f"Access policy {index + 1}"
    data.update(text=editor["working_text"], recommendations=editor["recommendations"])
    assert "Coverage The assessment covers the finance department. · 19 / 25" in data["text"]
    assert "• مراجعة النطاق" in data["text"]
    recommendation, = data["recommendations"]
    assert recommendation["item_id"] == "item-0"
    assert "النتيجة: Access policy 1" in recommendation["body"]
    for language, release in (("ar", "assessment-ar-1"), ("en", "assessment-en-2")):
        data["template_release"] = release
        body = render(data)
        verify(body, data)
        with ZipFile(BytesIO(body)) as archive:
            document = ET.fromstring(archive.read("word/document.xml"))
        assert "{{" not in "".join(document.itertext())
        paragraphs = document.findall(W + "body/" + W + "p")
        lines = ["".join(p.itertext()) for p in paragraphs]
        expected = data["text"].splitlines()
        start = lines.index(expected[0])
        assert lines[start:start + len(expected)] == expected
        for p in paragraphs[start:start + len(expected)]:
            assert p.find(W + "pPr/" + W + "bidi").get(W + "val") == str(int(language == "ar"))
        cells = ["".join(c.itertext()) for c in document.iter(W + "tc")]
        assert "".join(recommendation["body"].splitlines()) in cells
        print("PASS browser template to Word", language, len(body), "bytes")


if __name__ == "__main__":
    check(json.loads(sys.stdin.buffer.read()))
