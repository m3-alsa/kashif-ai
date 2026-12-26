"""A deadline policy belongs to one client. A reference dueDate never sets a client deadline."""
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.db.models import Max
from rest_framework import serializers

from access.api.engagements import UtcTime
from access.api.inputs import json_body
from access.mandates import found, require
from access.models import Client
from access.services import Denied
from .models import DeadlinePolicy
from .priority import RANK


def read(request):
    data = json_body(request)
    require(isinstance(data,dict) and set(data)=={"rules","zone","calendar","effective_at"}, "rules")
    require(data["calendar"] in ("calendar_days","weekdays"), "calendar")
    zone = data["zone"]
    require(isinstance(zone,str) and zone.isascii() and zone.isprintable() and 0<len(zone)<=64, "zone")
    try:
        ZoneInfo(zone)
    except (ValueError, ZoneInfoNotFoundError, OSError):
        raise Denied("invalid",422,field="zone") from None
    rules = data["rules"]
    require(isinstance(rules,list) and 0<len(rules)<=len(RANK), "rules")
    covered = set()
    for rule in rules:
        require(isinstance(rule,dict) and set(rule)=={"severity","days"}, "rules")
        level = rule["severity"]
        require(isinstance(level,str) and level in RANK and level not in covered, "rules")
        require(type(rule["days"]) is int and 1<=rule["days"]<=3650, "rules")
        covered.add(level)
    try:
        require(isinstance(data["effective_at"], str), "effective_at")
        data["effective_at"] = UtcTime().run_validation(data["effective_at"])
    except serializers.ValidationError:
        raise Denied("invalid",422,field="effective_at") from None
    return data


def approve(actor, pk, data):
    client = found(Client.objects.select_for_update(), pk=pk, active=True)
    last = DeadlinePolicy.objects.filter(client=client).aggregate(last=Max("revision"))["last"]
    return DeadlinePolicy.objects.create(client=client, revision=(last or 0)+1,
        approved_by=actor, calendar={"kind":data["calendar"]}, zone=data["zone"],
        rules={r["severity"]:r["days"] for r in data["rules"]}, effective_at=data["effective_at"])


def view(row):
    return dict(id=row.pk, revision=row.revision, policy=dict(zone=row.zone, calendar=row.calendar["kind"],
        effective_at=row.effective_at, rules=[dict(severity=k,days=d) for k,d in row.rules.items()]))
