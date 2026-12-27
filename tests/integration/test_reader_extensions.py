"""Trusted deployment metadata and user settings have independent boundaries."""
from hashlib import sha256
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"apps/server"))
from evidence.reader import parse
from evidence import extensions

SOURCE = "mapped_installed"
LOG = "REVIEW host=host.test|title=مراجعة|id=A1|risk=high"


class Extensions(unittest.TestCase):
    def test_isolation_exposes_only_reader_files_and_no_host_environment(self):
        from unittest.mock import patch
        from evidence.isolation import run
        with patch("evidence.isolation.subprocess.run") as call:
            call.return_value.stdout=b'{"state":"failed","issues":[{"code":"invalid_document","locator":"file"}],"rows":[]}'
            run(SOURCE,b"synthetic",{})
        args=call.call_args.args[0]
        for flag in ("--network=none","--read-only","--cap-drop=ALL","--security-opt=no-new-privileges",
                     "--user=65534:65534","--memory=192m","--log-driver=none"):
            self.assertIn(flag,args)
        self.assertFalse(any(arg.startswith(("--env","--volume","--privileged","-e=")) for arg in args))
        mounts=[args[i+1] for i,arg in enumerate(args) if arg=="--mount"]
        self.assertEqual(len(mounts),7)
        names={"reader.py","structured.py","extensions.py","tabular.py","mapped.py",*extensions.FILES}
        for mount in mounts:
            self.assertTrue(mount.endswith(",readonly"))
            self.assertIn(Path(mount.split("source=")[1].split(",target=")[0]).name,names)
        self.assertEqual(call.call_args.kwargs["input"],b"{}\nsynthetic")

    def test_approved_releases_never_fall_forward(self):
        catalog=extensions.installed()
        first=catalog["office-1"]
        opts=dict(index_rejected="true",tool="Lab Review",adapter="office-1",stamp=first["digest"],
                  address="host",identifier="id",name="title",severity="risk")
        result=parse(SOURCE,LOG.encode(),opts)
        self.assertEqual(result["rows"][0]["fields"]["name"],"مراجعة")
        self.assertEqual(result["rows"][0]["paths"]["severity"],"office-1 line 1 / risk")
        for bad in [dict(opts,adapter="missing"),dict(opts,stamp="0"*64),dict(opts,adapter="office-2"),
                    dict(opts,code="local"),dict(opts,file="/private")]:
            self.assertEqual(parse(SOURCE,LOG.encode(),bad)["state"],"failed")
        v2=dict(opts,adapter="office-2",stamp=catalog["office-2"]["digest"])
        self.assertEqual(parse(SOURCE,LOG.encode(),v2)["state"],"failed")
        self.assertEqual(parse(SOURCE,LOG.replace("|",";").encode(),v2)["rows"][0]["fields"],
                         result["rows"][0]["fields"])
        self.assertEqual(parse(SOURCE,(LOG+"\n"+LOG+"|id=X").encode(),opts)["rows"],[])

    def test_approved_new_manifest_without_source_edit(self):
        spec=dict(name="Another",version=3,output="finding-v1",format="txt",prefix="New ",
                  separator=";",assignment=":")
        digest=sha256(json.dumps(spec,sort_keys=True,separators=(",",":")).encode()).hexdigest()
        trust={"another-3":digest}
        entry=dict(id="another-3",spec=spec)
        self.assertEqual(extensions.discover([entry],trust)["another-3"]["digest"],digest)
        self.assertEqual(list(extensions.pairs("New x:1;y:2",spec)),[(1,{"x":"1","y":"2"})])
        for entries,pins in [([entry,entry],trust),([entry],{}),([entry],{"another-3":"0"*64}),
                             ([dict(entry,id="../dir")],trust)]:
            with self.assertRaises(ValueError):
                extensions.discover(entries,pins)
        for changes in [dict(code="forbidden"),dict(url="https://example.test"),dict(output="other"),
                        dict(version=True),dict(separator=":"),dict(prefix="\n")]:
            invalid=dict(spec,**changes)
            pin=sha256(json.dumps(invalid,sort_keys=True,separators=(",",":")).encode()).hexdigest()
            with self.assertRaises(ValueError):
                extensions.discover([dict(entry,spec=invalid)],{"another-3":pin})
