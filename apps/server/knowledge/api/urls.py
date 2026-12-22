from django.urls import path

from access.api.views import endpoint

urlpatterns = [
    path("dictionaries", endpoint, {"actions": {"GET": "dictionaries", "POST": "createDictionary"}}),
    path("dictionaries/<uuid:pk>/entries", endpoint, {"actions": {"GET": "entries", "POST": "addEntry"}}),
    path("entries/<uuid:pk>", endpoint, {"actions": {"PUT": "editEntry"}}),
    path("dictionaries/<uuid:pk>/publish", endpoint, {"actions": {"POST": "publishDictionary"}}),
]
