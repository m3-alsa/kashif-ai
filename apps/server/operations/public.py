"""Allowlisted reader monitoring policy. Private component settings never cross the API."""
DEFAULTS = {"sample_interval_seconds": 30, "stale_after_seconds": 300}
CHOICES = {"sample_interval_seconds": (15, 30, 60), "stale_after_seconds": (120, 300, 600)}


def seconds(settings, key):
    value = settings.get(key)
    return value if type(value) is int and value in CHOICES[key] else DEFAULTS[key]


def exposed(settings):
    return [{"key": key, "value": str(seconds(settings, key))} for key in DEFAULTS]


def parse_options(values):
    """Reject ambiguous patches, implicit type conversions and unrecognized values."""
    if not isinstance(values, list) or len(values) > len(DEFAULTS):
        raise ValueError
    result = {}
    for pair in values:
        if not isinstance(pair, dict) or pair.keys() != {"key", "value"}:
            raise ValueError
        key = pair["key"]
        if not isinstance(key, str) or key not in CHOICES or key in result:
            raise ValueError
        if pair["value"] not in tuple(map(str, CHOICES[key])):
            raise ValueError
        result[key] = int(pair["value"])
    return result
