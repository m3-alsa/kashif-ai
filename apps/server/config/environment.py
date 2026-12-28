"""Resolve the local deployment identity."""

ENVIRONMENTS = ("development", "test", "demo")


def environment_name(value: str | None) -> str:
    """Reject typos, aliases and implicit defaults before creating any local state."""
    if value not in (*ENVIRONMENTS, "desktop"):
        raise ValueError("KASHIF_ENV must be development, test, demo or desktop")
    return value


def database_config(env: dict[str, str]) -> dict:
    """Bind names and roles to the selected local deployment; never consume a DSN."""
    name = "kashif_" + environment_name(env.get("KASHIF_ENV"))
    role = env.get("KASHIF_DB_ROLE")
    if role not in ("migrator", "runtime", "worker"):
        raise ValueError("Invalid database role")
    port = env.get("KASHIF_DB_PORT", "")
    if not port.isascii() or not port.isdecimal() or not 1024 <= int(port) <= 65535:
        raise ValueError("Invalid local PostgreSQL port")
    if not env.get("KASHIF_DB_PASSWORD"):
        raise ValueError("Missing database password")
    return {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": name,
        "HOST": "db" if name == "kashif_desktop" else "127.0.0.1",
        "PORT": int(port),
        "USER": f"{name}_{role}",
        "PASSWORD": env["KASHIF_DB_PASSWORD"],
        "OPTIONS": {"connect_timeout": 5, "sslmode": "disable"},
    }
