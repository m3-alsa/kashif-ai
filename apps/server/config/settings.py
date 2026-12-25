"""Settings shared by the three local environments only."""
import os

from .environment import database_config, environment_name

ENVIRONMENT = environment_name(os.environ.get("KASHIF_ENV"))
DATABASES = {"default": database_config(dict(os.environ))}
SECRET_KEY = os.environ["KASHIF_SECRET_KEY"]
DEBUG = False
EVIDENCE_ROOT = os.environ.get("KASHIF_EVIDENCE_ROOT")
DATA_UPLOAD_MAX_NUMBER_FILES = 1
ALLOWED_HOSTS = ["localhost", "127.0.0.1"]
ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
INSTALLED_APPS = ["django.contrib.contenttypes", "django.contrib.auth",
                  "django.contrib.sessions", "rest_framework", "access", "workflow", "operations", "knowledge", "evidence", "findings", "reviews", "remediation"]
AUTH_USER_MODEL = "access.Account"
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
REST_FRAMEWORK = {
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
}
# Browsers share cookies across loopback ports. Keep the demo independent of development.
if ENVIRONMENT == "demo":
    SESSION_COOKIE_NAME = "kashif_demo_session"
    CSRF_COOKIE_NAME = "kashif_demo_csrf"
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
