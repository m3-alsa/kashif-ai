"""Offline Docker rejection checks for the mapped readers. Only generated inputs."""
import json
from pathlib import Path
import sys

root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/"apps/server"))
from evidence.isolation import run
from evidence.mapped import MEDIA
from test_tabular_results import workbook


def main():
    packages=json.loads((root/"packages/reader-contracts.json").read_text("utf-8"))
    invalid={
        "mapped_csv":b"host,id,title,risk\n"+b"host.test,F,Sample,high\n"*5001,
        "mapped_json":b'[{"id":"A","id":"B"}]',
        "mapped_jsonl":b'{"host":"host.test","id":"A","title":"Sample","risk":"high"}\n{}',
        "mapped_xml":b"<!DOCTYPE report><report/>",
        "mapped_yaml":b"items: &a [*a]\n",
        "mapped_txt":b"host|id|title|risk\nhost.test|F|Sample|high\nx",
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
