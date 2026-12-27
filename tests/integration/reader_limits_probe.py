"""Offline Docker rejection checks for the mapped readers. Only generated inputs."""
import json
from pathlib import Path
import sys
from hashlib import sha256
from tempfile import TemporaryDirectory
from unittest.mock import patch

root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/"apps/server"))
from evidence.isolation import run
from evidence import extensions
from evidence.mapped import MEDIA
from test_tabular_results import workbook


def extension_probe():
    """Install one test-only grammar into a temporary deployment. No source files change."""
    spec=dict(name="Example log",version=7,format="txt",output="finding-v1",prefix="CASE ",
              separator=",",assignment=":")
    digest=sha256(json.dumps(spec,sort_keys=True,separators=(",",":")).encode()).hexdigest()
    opts=dict(index_rejected="true",tool="Example log",adapter="case-7",stamp=digest,
              address="device",name="title",severity="status",identifier="ref")
    sample=b"CASE device:host.test,title:Sample,status:high,ref:F01"
    with TemporaryDirectory(dir=root/".local") as folder,patch.object(extensions,"CATALOG",Path(folder)):
        manifest,trust=[Path(folder)/name for name in extensions.FILES]
        manifest.write_text(json.dumps([dict(id="case-7",spec=spec)]))
        trust.write_text(json.dumps({"case-7":digest}))
        result=run("mapped_installed",sample,opts)
        if result["state"]!="complete" or result["rows"][0]["fields"]["identifier"]!="F01":
            raise AssertionError("isolated installation failed")
        trust.write_text("{}")
        result=run("mapped_installed",sample,opts)
        if result["rows"] or result["issues"][0]["code"]!="invalid_document":
            raise AssertionError("removed approval still usable")
        print("Temporary extension: installed, pinned, isolated, withdrawn OK",flush=True)


def main():
    extension_probe()
    packages=json.loads((root/"packages/reader-contracts.json").read_text("utf-8"))
    invalid={
        "mapped_csv":b"host,id,title,risk\n"+b"host.test,F,Sample,high\n"*5001,
        "mapped_json":b'[{"id":"A","id":"B"}]',
        "mapped_jsonl":b'{"host":"host.test","id":"A","title":"Sample","risk":"high"}\n{}',
        "mapped_xml":b"<!DOCTYPE report><report/>",
        "mapped_yaml":b"items: &a [*a]\n",
        "mapped_txt":b"host|id|title|risk\nhost.test|F|Sample|high\nx",
        "mapped_installed":b"REVIEW host=host.test|id=A1|title=Review|risk=high|id=B",
        "mapped_html":b"<table><tr><td>host</td></tr></table><script>bad</script>",
        "mapped_xlsx":workbook("<f>1+2</f>"),
    }
    for source in MEDIA:
        opts={o["key"]:o["value"] for o in packages[source]["defaults"]}
        for sample,codes in [(invalid[source],{"invalid_record","invalid_document","row_limit"}),
                             (b"x"*(8*1024*1024+1),{"size_limit"})]:
            result=run(source,sample,opts)
            if result["state"]!="failed" or result["rows"] or result["issues"][0]["code"] not in codes:
                raise AssertionError((source,result["state"],result["issues"][:1]))
        print(source,"rejection and size limit OK",flush=True)


if __name__=="__main__":
    main()
