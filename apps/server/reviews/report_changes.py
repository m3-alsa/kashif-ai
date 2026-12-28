"""Record only what changed on replacement. Never copy retired text, IDs or media."""
from .document import legacy


def changes(previous, current):
    before = previous.get("document") or legacy("")
    after = current.get("document") or legacy("")
    old = {s["id"]:(i,s) for i,s in enumerate(before["sections"],1)}
    result = []
    if before.get("style",{})!=after.get("style",{}):
        result.append(dict(kind="style",state="changed",position=0))
    for index,section in enumerate(after["sections"],1):
        position,prior = old.pop(section["id"],(None,None))
        kind = section["kind"]
        field = {"summary":"text","recommendations":"recommendations"}.get(kind)
        if prior is None:
            state = "added"
        elif prior!=section or (field and previous.get(field)!=current.get(field)):
            state = "changed"
        elif position!=index:
            state = "moved"
        else:
            continue
        result.append(dict(position=index,kind=kind,state=state))
    for position,removed in old.values():
        result.append(dict(position=position,kind=removed["kind"],state="removed"))
    return result
