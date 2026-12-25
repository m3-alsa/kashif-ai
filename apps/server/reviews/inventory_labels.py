"""Report-scoped references shared by snapshots, previews and Word."""


def asset_names(inventory):
    """Keep separate candidates distinct without disclosing URL paths or merging by name.

    Inventory order is frozen when a submission is signed. Codes are local to that snapshot.
    """
    rows = list(inventory)
    repeated = len({r["name"].casefold() for r in rows}) != len(rows)
    return {r["id"]: (f'A{i:02d} · {r["name"]}' if repeated else r["name"])
            for i, r in enumerate(rows, 1)}
