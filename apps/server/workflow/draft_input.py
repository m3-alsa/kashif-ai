"""Strict API02 draft inputs. Ownership and format are verified in the engagement transaction."""
from graphlib import CycleError, TopologicalSorter
from uuid import UUID

from access.services import Denied
from evidence.contracts import PACKAGES

PREVIEWS = {
    "nmap": "00000000-0000-4000-8000-000000000001",
    "nuclei": "00000000-0000-4000-8000-000000000002",
}


def is_training(summary):
    """Match the dashboard exclusion for drafts as well as launched samples."""
    return "sample" in summary or any(
        item.get("receipt_id") in PREVIEWS.values()
        for row in summary.get("draft_rows", {}).values()
        for item in row.get("inputs", [])
    )


def require(ok, path):
    if not ok:
        raise Denied("invalid", 422, field=path)


def uid(value, path):
    try:
        if isinstance(value, str) and str(UUID(value)) == value.lower():
            return value.lower()
    except ValueError:
        pass
    raise Denied("invalid", 422, field=path)


def array(value, path):
    require(isinstance(value, list) and len(value) <= 500, path)
    return value


def parse(body):
    """Normalize UUIDs before detecting duplicates and validate the entire graph before mutation."""
    require(body.keys() == {"name", "policy", "rows", "dependencies"}, "task")
    name = body["name"]
    require(isinstance(name, str) and name.strip() and len(name) <= 240 and "\x00" not in name
            and name.encode("utf8", "replace").decode() == name, "name")
    require(body["policy"] in ("wait", "continue_independent", "stop_remaining"), "policy")
    graph = TopologicalSorter()
    rows = {}
    training = None
    for index, row in enumerate(array(body["rows"], "rows")):
        path = f"rows/{index}"
        require(isinstance(row, dict) and row.keys() <= {
            "row_id", "source", "profile_version_id", "overrides", "inputs"}, path)
        key = uid(row.get("row_id"), path+"/row_id")
        require(key not in rows, path+"/row_id")
        graph.add(key)
        source = row.get("source")
        if "source" in row:
            require(isinstance(source, str) and source in PACKAGES, path+"/source")
        pin = None
        if "profile_version_id" in row:
            pin = uid(row["profile_version_id"], path+"/profile_version_id")
            require(source, path+"/source")
        changes = {}
        for pair in array(row.get("overrides", []), path+"/overrides"):
            require(pin and isinstance(pair, dict) and pair.keys() == {"key","value"}
                    and isinstance(pair["key"], str) and pair["key"] not in changes
                    and isinstance(pair["value"], str), path+"/overrides")
            changes[pair["key"]] = pair["value"]
        inputs = array(row.get("inputs", []), path+"/inputs")
        # The two bundled definitions each support exactly one primary input.
        require(len(inputs) <= 1, path+"/inputs")
        if inputs:
            item = inputs[0]
            require(source and isinstance(item, dict) and item.keys() == {"role", "receipt_id"}
                    and item["role"] == "primary", path+"/inputs")
            receipt = uid(item["receipt_id"], path+"/inputs")
            # Empty rows have no provenance yet. The first linked row sets the
            # mode for the entire graph, including when replacing an old draft.
            preview = receipt in PREVIEWS.values()
            if training is not None and preview != training:
                raise Denied("invalid", 422, field=path+"/inputs", issue="mixed_inputs")
            training = preview
            inputs = [dict(role="primary", receipt_id=receipt)]
        rows[key] = dict(source=source, profile_version_id=pin, overrides=changes, inputs=inputs)

    edges = []
    for index, edge in enumerate(array(body["dependencies"], "dependencies")):
        path = f"dependencies/{index}"
        require(isinstance(edge, dict) and edge.keys() == {"consumer","provider","required_output_role"}, path)
        child, parent = (uid(edge[k], path+"/"+k) for k in ("consumer","provider"))
        require(child in rows and parent in rows and child != parent and (child,parent) not in edges, path)
        # No published output-role contract before D06.
        require(edge["required_output_role"] == "@complete", path+"/required_output_role")
        graph.add(child, parent)
        edges.append((child,parent))
    try:
        graph.prepare()
    except CycleError:
        raise Denied("invalid", 422, field="dependencies") from None
    return rows, edges


def check_pin(row, pin, previous, index):
    """Pins may survive retirement on the original operation only. Never substitute a revision."""
    path = f"rows/{index}"
    require(pin and pin.profile.source == row["source"], path+"/profile_version_id")
    if not pin.profile.active or pin.state != "published":
        require(previous and previous.profile_version_id == pin.id
                and previous.overrides == row["overrides"], path+"/profile_version_id")
    rules = {option["key"]:option for option in pin.schema_spec["options"]}
    for key, value in row["overrides"].items():
        require(key in pin.allowed_changes["keys"], path+"/overrides")
        rule = rules[key]
        choices = ("true","false") if rule["kind"] == "boolean" else rule["choices"]
        require(value in choices, path+"/overrides")
    row["overrides"] = {k:v for k,v in row["overrides"].items() if v != pin.defaults[k]}
