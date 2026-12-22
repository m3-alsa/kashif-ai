"""Local foundation probe. No user data or database identifiers are returned."""
from django.db import connection
from django.http import JsonResponse
from django.urls import include, path
from django.views.decorators.http import require_GET


@require_GET
def ready(request):
    """Verify the runtime role can read the initial schema without reading rows."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT id FROM k_account LIMIT 0")
    return JsonResponse({"ready": True})


urlpatterns = [
    path("health/ready/", ready),
    path("api/v1/", include("access.api.urls")),
    path("api/v1/", include("knowledge.api.urls")),
    path("api/v1/", include("evidence.urls")),
]
