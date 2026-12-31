"""One short-lived intent per local service. The web app cannot access the Docker daemon."""
from datetime import datetime, timedelta

ACTIONS = {"foundation.samples": "restart_worker", "foundation.broker": "reconnect_broker"}
WINDOW = timedelta(minutes=5)


def action_for(code, environment):
    return ACTIONS.get(code) if environment == "desktop" else None


def timestamp(value):
    try:
        stamp = datetime.fromisoformat(value)
        return stamp if stamp.tzinfo else None
    except (ValueError, TypeError):
        return None


def due(options, started, now):
    requested = timestamp(options.get("maintenance_at"))
    return bool(requested and started < requested <= now < requested + WINDOW)


def status(options, observed, now):
    requested = timestamp(options.get("maintenance_at"))
    if not requested:
        return "idle"
    started = timestamp(observed)
    if started and requested <= started < requested + WINDOW and started <= now:
        return "observed"
    return "pending" if requested <= now < requested + WINDOW else "expired"
