"""Pure contract tests for the standalone, offline reader entrypoint."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/server"))
from evidence.reader import parse


class ReaderTests(unittest.TestCase):
    def test_registry_has_one_engine_per_contract(self):
        import json
        from evidence.reader import ENGINES, registry
        packages = json.loads((Path(__file__).resolve().parents[2]/"packages/reader-contracts.json").read_text())
        self.assertEqual(set(ENGINES), set(packages))
        with self.assertRaises(ValueError):
            registry(ENGINES["csv"], ENGINES["csv"])
        self.assertEqual(parse("unknown", b"something", {})["state"], "failed")

    def test_mapped_inventory_keeps_original_column_locations(self):
        from evidence.isolation import checked
        data = "Owner;حالة الجهاز;Device IP\r\nprivate;UP;192.0.2.4\r\n".encode()
        mapping = dict(address_column="Device IP", status_column="حالة الجهاز")
        self.assertEqual(parse("csv", data, {})["state"], "failed")
        result = checked(parse("csv", data, mapping), "csv")
        self.assertEqual(result["state"], "complete")
        self.assertEqual(result["rows"][0]["fields"], {"address":"192.0.2.4", "status":"up"})
        self.assertEqual(result["rows"][0]["paths"],
                         {"address":"record 2 / Device IP", "status":"record 2 / حالة الجهاز"})
        self.assertNotIn("private", str(result))

    def test_mapping_rejects_ambiguity_without_weakening_legacy_reader(self):
        data = b"IP,State,Notes\n192.0.2.1,down,ok"
        mapping = dict(address_column="IP", status_column="State")
        for options in (dict(address_column="IP"), dict(mapping, status_column="ip"),
                        dict(mapping, address_column="missing"), dict(mapping, address_column=1)):
            self.assertEqual(parse("csv", data, options)["state"], "failed")
        for raw in (data.replace(b"Notes", b"ip"), data.replace(b"down", b"other"),
                    data+b"\n192.0.2.5,up", data.replace(b"State", b"")):
            self.assertEqual(parse("csv", raw, mapping)["state"], "failed")
        self.assertEqual(parse("csv", b"address,status,notes\n192.0.2.1,up,x", {})["state"], "failed")

    def test_xml_locations_and_sections(self):
        data = b'<nmaprun><host><status state="up"/><address addr="192.0.2.1"/><ports><port protocol="tcp" portid="80"><state state="open"/></port></ports></host><host/></nmaprun>'
        result = parse("nmap", data, {"missing_fields":"flag","sections":"hosts_services"})
        self.assertEqual(result["state"], "partial")
        self.assertEqual(result["rows"][1]["fields"]["port"], "80")
        self.assertEqual(result["rows"][1]["locator"], "/nmaprun/host[1]/ports/port[1]")
        self.assertEqual(len(parse("nmap", data, {"missing_fields":"flag","sections":"hosts"})["rows"]), 1)
        self.assertEqual(parse("nmap", data, {"missing_fields":"reject"})["rows"], [])

    def test_large_inventory_is_complete_and_limits_stay_source_specific(self):
        from evidence.isolation import checked

        ports = b''.join(
            f'<port protocol="tcp" portid="{i}"><state state="open"/></port>'.encode()
            for i in range(1, 10))
        host = b'<host><status state="up"/><address addr="example.test"/><ports>'+ports+b'</ports></host>'
        def inventory(size, sections="hosts_services"):
            return parse("nmap", b"<nmaprun>"+host*size+b"</nmaprun>", {"sections":sections})

        fleet = inventory(600)
        self.assertEqual(fleet["state"], "complete")
        self.assertEqual(len(fleet["rows"]), 6000)
        self.assertEqual(fleet["rows"][-1]["locator"], "/nmaprun/host[600]/ports/port[9]")
        self.assertEqual(len(inventory(600,"hosts")["rows"]), 600)
        self.assertIs(checked(fleet, "nmap"), fleet)
        with self.assertRaises(ValueError):
            checked(fleet, "nuclei")
        boundary = inventory(1000)
        self.assertEqual(len(checked(boundary, "nmap")["rows"]), 10000)
        blocked = inventory(1001)
        self.assertEqual(blocked["state"], "failed")
        self.assertFalse(blocked["rows"])
        self.assertEqual(blocked["issues"], [{"code":"row_limit","locator":"/nmaprun/host[1001]"}])
        line = b'{"template-id":"demo","matched-at":"example.test"}\n'
        self.assertEqual(parse("nuclei", line*5001, {})["issues"][0]["code"], "row_limit")

    def test_partial_and_strict(self):
        data = b'{"template-id":"A","matched-at":"example.test","request":"private"}\n\n{}\n'
        result = parse("nuclei", data, {"invalid_lines":"partial_review"})
        self.assertEqual(result["state"], "partial")
        self.assertEqual(result["issues"][0]["locator"], "line 3")
        self.assertNotIn("private", str(result))
        self.assertEqual(parse("nuclei", data, {"invalid_lines":"reject"})["state"], "failed")

    def test_inert_inventory_headers_preserve_bytes_and_locations(self):
        from evidence.vault import classify
        prefix = b'<?xml version="1.0" encoding="UTF-8"?>\r\n<!DOCTYPE nmaprun>\r\n'
        style = b'<?xml-stylesheet href="file:///absent.xsl" type="text/xsl"?>\n'
        doc = b'<nmaprun><host><status state="up"/><address addr="192.0.2.3"/></host></nmaprun>'
        for header in (prefix, style, prefix+style):
            data = header+doc
            self.assertEqual(classify("inventory.xml", data), "application/xml")
            self.assertEqual(parse("nmap", data, {}), parse("nmap", doc, {}))
            self.assertEqual(data, header+doc)

    def test_reject_active_or_unrelated_xml_at_both_boundaries(self):
        from evidence.vault import classify
        for data in (b'<!DOCTYPE nmaprun SYSTEM "file:///absent"><nmaprun/>',
                     b'<!DOCTYPE nmaprun [<!ENTITY x "value">]><nmaprun>&x;</nmaprun>',
                     b'<!DOCTYPE nmaprun []><nmaprun/>',
                     b'<!DOCTYPE nmaprun><other/>', b'<?xml-stylesheet href="a"?><other/>',
                     b'<nmaprun><?xml-stylesheet href="a"?></nmaprun>',
                     b'<!DOCTYPE nmaprun><!DOCTYPE nmaprun><nmaprun/>',
                     b'<?include href="a"?><nmaprun/>', b'<!DOCTYPE other><nmaprun/>'):
            with self.subTest(data=data):
                with self.assertRaises(ValueError):
                    classify("sample.xml", data)
                self.assertEqual(parse("nmap", data, {})["state"], "failed")

    def test_unverified_empty_upload_is_not_a_clean_result(self):
        from evidence.vault import classify
        for data in (b"", b" \n"):
            with self.assertRaises(ValueError):
                classify("upload.jsonl", data)
            self.assertEqual(parse("nuclei", data, {})["state"], "failed")

    def test_unsafe_or_wrong_format(self):
        for data in (b'<!DOCTYPE other><nmaprun/>', b'<root/>', b'bad'):
            self.assertEqual(parse("nmap", data, {})["state"], "failed")
        self.assertEqual(parse("nuclei", b'{"matched-at":"a","template-id":"b","template-id":"d"}', {})["state"], "failed")

    def test_csv_fixture(self):
        self.assertEqual(parse("csv", b"address,status\n192.0.2.2,up\n", {})["rows"][0]["fields"]["status"], "up")

    def test_nuclei_every_accepted_location_can_be_projected(self):
        from evidence.isolation import checked
        import json
        valid = b'{"template-id":"t","matched-at":"office.test:443"}\n'
        for loc in ("https://[invalid", "https://", "/only-path", "bad host", "office.test:65536"):
            body = valid + json.dumps({"template-id":"x", "matched-at":loc}).encode()
            self.assertEqual(parse("nuclei", body, {})["state"], "failed", loc)
            result = checked(parse("nuclei", body, {"invalid_lines":"partial_review"}), "nuclei")
            self.assertEqual(result["state"], "partial")
            self.assertEqual(result["issues"], [{"code":"invalid_endpoint", "locator":"line 2"}])
            self.assertEqual(len(result["rows"]), 1)
        result["rows"][0]["fields"]["matched-at"] = "https://[invalid"
        with self.assertRaises(ValueError):
            checked(result,"nuclei")

    def test_native_fields_keep_locators_and_exclude_untrusted_payload(self):
        from evidence.isolation import checked
        line = b'{"template-id":"T","matched-at":"https://example.test/","ip":"192.0.2.1","port":443,"response":"private","info":{"classification":{"cve-id":["CVE-2026-1111","CVE-2026-2222"]}}}'
        options = {"retain_metadata":"true"}
        result = checked(parse("nuclei", line, options),"nuclei",options)
        row = result["rows"][0]
        self.assertEqual((row["fields"]["ip"],row["fields"]["port"]), ("192.0.2.1","443"))
        self.assertEqual(row["fields"]["cve.2"],"CVE-2026-2222")
        self.assertEqual(row["paths"]["cve.2"],"line 1 / info.classification.cve-id[1]")
        self.assertNotIn("private",str(row))
        self.assertEqual(set(parse("nuclei",line,{})["rows"][0]["fields"]),{"template-id","matched-at"})
        xml = b'<nmaprun><host><status state="up"/><address addr="192.0.2.1"/><hostnames><hostname name="example.test"/></hostnames></host></nmaprun>'
        host = checked(parse("nmap",xml,{}),"nmap")["rows"][0]
        self.assertEqual(host["fields"]["hostname"],"example.test")
        self.assertEqual(host["paths"]["hostname"],"/nmaprun/host[1]/hostnames/hostname[1]/@name")

    def test_rejected_host_accounts_for_selected_children(self):
        body = b'<nmaprun><host><ports><port/><port/></ports></host><host><address addr="test"/><status state="up"/></host></nmaprun>'
        result = parse("nmap", body, {"sections":"hosts_services","missing_fields":"flag"})
        self.assertEqual([i["locator"] for i in result["issues"]],[
            "/nmaprun/host[1]", "/nmaprun/host[1]/ports/port[1]", "/nmaprun/host[1]/ports/port[2]"])

    def test_upload_invalid_jsonl_gives_line_without_content(self):
        from evidence.vault import classify
        with self.assertRaises(ValueError) as bad:
            classify("export.jsonl",b'{}\n\n{"secret"\n')
        self.assertEqual(getattr(bad.exception,"line",None),3)
        self.assertNotIn("secret",str(bad.exception))

    def test_inventory_multiple_addresses_and_reported_identifiers(self):
        from evidence.isolation import checked
        body = b"""<nmaprun><host><status state="up"/><address addr="192.0.2.1" addrtype="ipv4"/>
          <address addr="2001:db8::1" addrtype="ipv6"/>
          <ports><port protocol="tcp" portid="443"><state state="open"/>
          <service name="https"><cpe>cpe:/a:example:web</cpe></service></port></ports></host></nmaprun>"""
        result = checked(parse("nmap",body,{"sections":"hosts_services"}),"nmap")
        host, service = result["rows"]
        self.assertEqual(host["fields"]["address.2"],"2001:db8::1")
        self.assertEqual(host["paths"]["address.2"],"/nmaprun/host[1]/address[2]/@addr")
        self.assertEqual(service["fields"]["cpe.1"],"cpe:/a:example:web")
        self.assertEqual(service["paths"]["cpe.1"],"/nmaprun/host[1]/ports/port[1]/service/cpe[1]")

    def test_untrusted_reader_cannot_forge_metadata_or_ignore_privacy(self):
        from evidence.isolation import checked
        body = b'{"template-id":"x","matched-at":"office.test","ip":"192.0.2.1","port":"443"}'
        options = {"retain_metadata":"true"}
        result = parse("nuclei",body,options)
        with self.assertRaises(ValueError):
            checked(result,"nuclei",{"retain_metadata":"false"})
        for key, value in (("ip","private"), ("port","-1")):
            result = parse("nuclei",body,options)
            result["rows"][0]["fields"][key] = value
            with self.assertRaises(ValueError):
                checked(result,"nuclei",options)


class TransportTests(unittest.TestCase):
    def test_only_explicit_transport_with_provenance(self):
        from evidence.isolation import checked
        raw = b'{"template-id":"A","matched-at":"example.test:443","transport":"TCP","type":"http"}'
        opts = {"retain_metadata":"true"}
        row = checked(parse("nuclei",raw,opts),"nuclei",opts)["rows"][0]
        self.assertEqual(row["fields"]["transport"],"tcp")
        self.assertEqual(row["paths"]["transport"],"line 1 / transport")
        for data in (raw.replace(b'"transport":"TCP",',b''),raw.replace(b'TCP',b'other')):
            self.assertNotIn("transport",parse("nuclei",data,opts)["rows"][0]["fields"])
        self.assertNotIn("transport",parse("nuclei",raw,{})["rows"][0]["fields"])
