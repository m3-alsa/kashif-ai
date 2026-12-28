"""Settings shared by the three local environments only."""
import os

from .environment import database_config, environment_name

ENVIRONMENT = environment_name(os.environ.get("KASHIF_ENV"))
DATABASES = {"default": database_config(dict(os.environ))}
SECRET_KEY = os.environ["KASHIF_SECRET_KEY"]
DEBUG = False
EVIDENCE_ROOT = os.environ.get("KASHIF_EVIDENCE_ROOT")
# Capacity is reserved before durable writes. Deployments may lower these finite
# local defaults, but invalid or unbounded values must fail during startup.
def byte_limit(name, default):
    try:
        value = int(os.environ.get(name, default))
    except (TypeError, ValueError):
        raise RuntimeError(f"{name} must be a positive byte count") from None
    if value <= 0:
        raise RuntimeError(f"{name} must be a positive byte count")
    return value


EVIDENCE_ACTOR_QUOTA_BYTES = byte_limit("KASHIF_EVIDENCE_ACTOR_QUOTA_BYTES", 1024**3)
EVIDENCE_ENGAGEMENT_QUOTA_BYTES = byte_limit("KASHIF_EVIDENCE_ENGAGEMENT_QUOTA_BYTES", 4 * 1024**3)
EVIDENCE_VAULT_QUOTA_BYTES = byte_limit("KASHIF_EVIDENCE_VAULT_QUOTA_BYTES", 16 * 1024**3)
EVIDENCE_MIN_FREE_BYTES = byte_limit("KASHIF_EVIDENCE_MIN_FREE_BYTES", 512 * 1024**2)
DATA_UPLOAD_MAX_NUMBER_FILES = 1
ALLOWED_HOSTS = ["localhost", "127.0.0.1"]
ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
INSTALLED_APPS = ["django.contrib.contenttypes", "django.contrib.auth",
                  "django.contrib.sessions", "rest_framework", "access", "workflow", "operations", "knowledge", "evidence", "findings", "reviews", "remediation"]
AUTH_USER_MODEL = "access.Account"
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "access.middleware.KashifSessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
REST_FRAMEWORK = {
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
}
# Ports do not isolate cookies. Avoid collisions with other local Django apps.
SESSION_COOKIE_NAME = f"kashif_{ENVIRONMENT}_session"
CSRF_COOKIE_NAME = f"kashif_{ENVIRONMENT}_csrf"
SESSION_COOKIE_SECURE = True
SESSION_COOKIE_HTTPONLY = True
CSRF_COOKIE_SECURE = True
CSRF_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 8 * 60 * 60
CSRF_FAILURE_VIEW = "access.api.views.csrf_failure"
DATA_UPLOAD_MAX_MEMORY_SIZE = 65536
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation." + validator, "OPTIONS": options}
    for validator, options in (
        ("MinimumLengthValidator", {"min_length": 15}),
        ("UserAttributeSimilarityValidator", {"user_attributes": ("login", "display_name")}),
        ("CommonPasswordValidator", {}),
        ("NumericPasswordValidator", {}),
    )
]
USE_TZ = True
TIME_ZONE = "UTC"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
