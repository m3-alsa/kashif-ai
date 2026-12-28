"""Presentation-only grouping of accepted evidence. This module has no live models."""
from collections import Counter, defaultdict

from .inventory_labels import asset_names
from .word import AR_LABELS, paragraph, table


def present(body,section,data,labels,files,rtl):
    """Filter by snapshot item ID, never by a mutable finding, host name or current severity."""
    kind = section["kind"]
    selected = set(section.get("item_ids",labels))
    items = [row for row in data["items"] if row["id"] in selected]
    overview = data["overview"]
    inventory = overview.get("inventory",[])
    names = asset_names(inventory)

    def t(en,ar):
        return ar if rtl else en

    def label(key):
        return AR_LABELS.get(key,key) if rtl else key

    def source(row):
        return sorted({files[entry["receipt_id"]] for entry in row["evidence"]})

    def grid(headers,widths,rows):
        table(body,headers,widths,rows,rtl=rtl)

    item = label("Item")
    if kind=="chart":
        order = ("critical","high","medium","low","info","unknown")
        counts = Counter(row["values"]["severity"] if row["values"]["severity"] in order else "unknown" for row in items)
        values = []
        for severity in order:
            if not counts[severity]:
                continue
            fraction = counts[severity]/len(items)
            values.append((label(severity),counts[severity],f"{fraction:.0%}","■"*max(1,round(20*fraction))))
        grid([t("Severity","الخطورة"),t("Occurrences","الظهورات"),t("Share","النسبة"),t("Distribution","التوزيع")],
             [1900,1500,1300,5000],values)
        paragraph(body,t("Source items","البنود المصدرية")+" · "+", ".join(labels[row["id"]] for row in items),rtl=rtl)
    elif kind in ("risks","findings"):
        rows = []
        for row in items:
            values = row["values"]
            asset_id = values.get("asset_id")
            target = names.get(asset_id,asset_id or label("Not specified"))
            if values.get("service_id"):
                target += "\n"+overview.get("service_names",{}).get(values["service_id"],values["service_id"])
            priority = values.get("priority")
            priority = "P"+str(priority) if type(priority) is int else priority or label("Unranked")
            assessment = label(values["verdict"])+" · "+label(values["severity"])+" · "+str(priority)
            if kind=="risks":
                assessment += "\n"+t("Asset importance","أهمية الأصل")+" · "+str(values.get("criticality") or label("Not specified"))
            rows.append([labels[row["id"]],row["title"]+"\n"+target,assessment,"\n".join(source(row))])
        grid([item,label("Finding and asset"),label("Verdict and risk"),label("Evidence")],[1020,3610,2750,2320],rows)
    elif kind=="inventory":
        refs = defaultdict(list)
        for row in items:
            refs[row["values"].get("asset_id")].append(labels[row["id"]])
        grid([item,label("Asset"),label("Reported services")],[1950,3250,4500],
             [[", ".join(refs[a["id"]]),names[a["id"]],"\n".join(a["services"]) or label("Not established")]
              for a in inventory if a["id"] in refs])
    elif kind=="evidence":
        receipts = {r["id"]:r for r in overview["receipts"]}
        refs = []
        for row in items:
            for entry in row["evidence"]:
                receipt = receipts[entry["receipt_id"]]
                refs.append([labels[row["id"]],files[receipt["id"]],entry["field"]+" · "+entry["locator"],
                             receipt["original_name"]+"\n"+receipt["sha256"]])
        grid([item,label("Evidence"),label("Source locations"),label("File and SHA-256")],[1100,1850,3100,3650],refs)
    elif kind=="recommendations":
        grid([item,label("Recommended action")],[1500,8200],
             [[labels[n["item_id"]],n["body"]] for n in data["recommendations"] if n["item_id"] in selected])
    else:
        raise ValueError("Unsupported dynamic section")
