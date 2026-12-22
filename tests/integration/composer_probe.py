"""D04.2 uses the active engagement from the disposable D03.3 scenario."""
from uuid import uuid4

from dictionary_probe import api, check
from evidence.contracts import PACKAGES


def exercise(write, manager, analyst, reviewer, other, path, period):
    collection = path + "/tasks"

    def publish(source, code):
        reader = write("readers", dict(code=code, source=source, name=code))
        versions = "readers/"+reader["id"]+"/versions"

        def next_revision():
            parent = next(r for r in api(manager,"readers")["items"] if r["id"] == reader["id"])
            draft = write(versions, PACKAGES[source], version=parent["version"])
            return write("profiles/"+draft["id"]+"/transition",
                         dict(state="published", reason="Synthetic"), 200, draft["version"])["id"]

        return next_revision

    xml = publish("nmap", "composer.xml")
    first = xml()
    second = publish("nuclei", "composer.jsonl")()
    a, b, c = [str(uuid4()) for _ in range(3)]
    sample = dict(receipt_id="00000000-0000-4000-8000-000000000001", role="primary")
    rows = [dict(row_id=a, source="nmap", profile_version_id=first, inputs=[sample]),
            dict(row_id=b, source="nmap", profile_version_id=first),
            dict(row_id=c, source="nuclei", profile_version_id=second)]
    edge = dict(provider=a, consumer=c, required_output_role="@complete")
    data = dict(name="Review", policy="wait", rows=rows, dependencies=[edge])
    api(other, collection, expected=404)
    for person in (manager, reviewer, analyst):
        api(person, collection, data, 403, period=api(person, "auth/session")["period_id"], key=uuid4())
    key = uuid4()

    def create():
        return api(analyst, collection, data, 201, period=period, key=key)

    saved = create()
    check(saved == create() and len(saved["issues"]) == 2, "draft replay or missing inputs")
    route = "tasks/" + saved["id"]
    api(other, route, expected=404)
    original = api(analyst, route)
    check(api(reviewer, collection)["items"] == [original] == [api(manager,route)], "task read")
    check(len({r["operation_id"] for r in original["rows"]}) == 3, "shared operations")
    api(reviewer,route,data,403,period=period,version=1,key=uuid4(),method="put")

    def put(body, status=422, version=1):
        return api(analyst,route,body,status,period=period,version=version,key=uuid4(),method="put")

    for invalid in ([edge,dict(edge,provider=c,consumer=a)], [edge,edge],
                    [dict(edge,consumer=str(uuid4()))], [dict(edge,consumer=a)]):
        put(dict(data,dependencies=invalid))
    for changes in (dict(row_id=b), dict(inputs=[sample,sample]), dict(source="nuclei"),
                    dict(inputs=[dict(sample,receipt_id=str(uuid4()))]),
                    dict(overrides=[dict(key="preserve_source",value="false")]),
                    dict(overrides=[dict(key="sections",value="bad")]), dict(profile_version_id=str(uuid4()))):
        put(dict(data,rows=[dict(rows[0],**changes),*rows[1:]]))
    check(api(analyst,route) == original, "rejected edit mutated rows")
    changed = dict(rows[0],overrides=[dict(key="sections",value="hosts")])
    edited = dict(data,rows=[rows[2],changed,rows[1]],policy="continue_independent")
    put(edited,200)
    put(data,409)
    current = api(analyst,route)
    check([r["row_id"] for r in current["rows"]] == [c,a,b], "lost order")
    check(current["rows"][1]["overrides"] == changed["overrides"]
          and not current["rows"][2]["overrides"], "shared overrides")
    check(current["rows"][1]["operation_id"] == original["rows"][0]["operation_id"]
          and current["dependencies"] == [edge], "lost identity")
    from intervention_probe import exercise as interventions
    interventions(analyst, reviewer, other, period, path, data)
    xml()
    put(dict(data,rows=[dict(changed,row_id=str(uuid4()))],dependencies=[]),422,2)
    result = put(dict(data,rows=[changed],dependencies=[]),200,2)
    check(result["issues"] and api(analyst,route)["rows"][0]["profile_version_id"] == first,
          "silent upgrade or retired pin hidden")
    status = "requests/"+str(key)+"?action=createTask"
    check(api(analyst,status,period=period)["result_ref"] == saved["id"],"lost receipt")
    # A policy-only edit must not advance every pinned operation's version.
    snapshot = api(analyst,route)["rows"]
    put(dict(data,rows=[changed],dependencies=[],policy="stop_remaining"),200,3)
    check(api(analyst,route)["rows"] == snapshot, "unrelated policy change bumped operation")
    print("D04.2: scoped drafts, replay, graph, options, reorder, removal and stale pins OK",flush=True)
    return route, status, data, key
