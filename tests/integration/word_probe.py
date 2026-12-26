"""D10.1 document rehearsal. No network, project database or customer files."""
from pathlib import Path
import sys
from io import BytesIO
from zipfile import ZipFile
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps/server"))
from reviews.word import render, verify, W


def sample():
    items = [
        dict(id=str(i), title=f"Access policy {i} · شروط الوصول إلى الإدارة",
             values=dict(finding_id=str(i),severity="medium",priority="P2",asset_id="office",
                         service_id=None,verdict="confirmed" if i < 60 else "potential"),
             evidence=[dict(receipt_id="r1",locator=f"line {i}",field="title")])
        for i in range(1,86)
    ]
    overview = dict(scope=dict(limits=["Office systems"],exclusions=["Guest wireless"]),
        tasks=[], operations=[], attempts=[],assets=1, services=0,relations=0,
        gaps=["The available evidence covers only the main office."], findings=len(items),
        inventory=[dict(id="office",name="Finance workstation",services=[])],
        receipts=[dict(id="r1",number=3,original_name="سجل المراجعة.jsonl",sha256="ad"*32,
                       observed="2026-12-24")])
    return dict(reference="KAI-REVIEW-01",client="Cedar Trading",case="E09",
        period="1–24 December 2026",text="Access control assessment\n"+"Long text & <quotes> " * 60,
        overview=overview,items=items,
        recommendations=[dict(item_id="1",body="Confirm the owner. تحقق من صلاحية الحساب. " * 45)])


if __name__ == "__main__":
    data = sample()
    body = render(data)
    verify(body, data)
    assert body == render(data), "identical input changed file"
    with ZipFile(BytesIO(body)) as package:
        xml = ET.fromstring(package.read("word/document.xml"))
        tables = xml.findall(".//"+W+"tbl")
        assert tables and all(t.find(W+"tr/"+W+"trPr/"+W+"tblHeader") is not None for t in tables)
        text="".join(xml.itertext())
        assert "Access policy 85" in text and "الإدارة" in text and "E09-EV-003" in text
        assert xml.find(".//"+W+"rtl") is not None
    arabic = dict(data, template_release="assessment-ar-1")
    localized = render(arabic)
    verify(localized, arabic)
    assert localized == render(arabic) and localized != body
    with ZipFile(BytesIO(localized)) as archive:
        doc = ET.fromstring(archive.read("word/document.xml"))
        words = "".join(doc.itertext())
        assert all(term in words for term in ("الملخص التنفيذي", "فهرس الأدلة", "متوسطة", "Access policy 85", "E09-EV-003", "P2"))
        assert "Executive Summary" not in words
        assert all(e.get(W+"val")=="1" for e in doc.iter(W+"bidiVisual"))
        assert doc.find(".//"+W+"sectPr/"+W+"bidi").get(W+"val")=="1"
    try:
        verify(localized, data)
    except ValueError:
        pass
    else:
        raise AssertionError("wrong language accepted")
    for bad in [body[:30],b"",b"not a file"]:
        try:
            verify(bad, data)
        except ValueError:
            continue
        raise AssertionError("invalid document accepted")
    data["recommendations"][0]["item_id"]="other"
    try:
        render(data)
    except ValueError:
        pass
    else:
        raise AssertionError("unknown item")
    if "--preview" in sys.argv:
        (ROOT/".local/d101-sample.docx").write_bytes(body)
        (ROOT/".local/r3-arabic-sample.docx").write_bytes(localized)
    print(f"D10.1 Word: bilingual, {len(tables)} repeated table headers, 85 findings, references and file integrity OK")
