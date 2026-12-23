from django.urls import path
from access.api.views import endpoint

urlpatterns = [
    path("engagements/<uuid:pk>/batches", endpoint, {"actions":{"GET":"batches", "POST":"createBatch"}}),
    path("batches/<uuid:pk>/receipts", endpoint, {"actions":{"GET":"receipts", "POST":"uploadReceipt"}}),
    path("receipts/<uuid:pk>", endpoint, {"actions":{"GET":"receipt"}}),
    path("receipts/<uuid:pk>/file", endpoint, {"actions":{"GET":"receiptFile"}}),
    path("receipts/<uuid:pk>/copies", endpoint, {"actions":{"POST":"prepareCopy"}}),
    path("receipts/<uuid:pk>/integrity", endpoint, {"actions":{"GET":"integrity"}}),
    path("readers", endpoint, {"actions":{"GET":"readers", "POST":"createReader"}}),
    path("readers/<uuid:pk>", endpoint, {"actions":{"PUT":"toggleReader"}}),
    path("readers/<uuid:pk>/versions", endpoint, {"actions":{"GET":"profiles","POST":"createProfile"}}),
    path("profiles/<uuid:pk>", endpoint, {"actions":{"GET":"profile","PUT":"editProfile"}}),
    path("profiles/<uuid:pk>/transition", endpoint, {"actions":{"POST":"profileTransition"}}),
]
