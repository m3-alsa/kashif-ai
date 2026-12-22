from django.urls import path
from access.api.views import endpoint

urlpatterns = [
    path("readers", endpoint, {"actions":{"GET":"readers", "POST":"createReader"}}),
    path("readers/<uuid:pk>", endpoint, {"actions":{"PUT":"toggleReader"}}),
    path("readers/<uuid:pk>/versions", endpoint, {"actions":{"GET":"profiles","POST":"createProfile"}}),
    path("profiles/<uuid:pk>", endpoint, {"actions":{"GET":"profile","PUT":"editProfile"}}),
    path("profiles/<uuid:pk>/transition", endpoint, {"actions":{"POST":"profileTransition"}}),
]
