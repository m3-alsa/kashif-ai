from django.urls import path
from access.api.views import endpoint

urlpatterns = [
    path("reader-extensions",endpoint,{"actions":{"GET":"readerExtensions"}}),
    path("reader-proposals",endpoint,{"actions":{"GET":"readerProposals"}}),
    path("engagements/<uuid:pk>/reader-proposals",endpoint,{"actions":{"POST":"createReaderProposal"}}),
    path("reader-proposals/<uuid:pk>",endpoint,{"actions":{"PUT":"editReaderProposal"}}),
    path("reader-proposals/<uuid:pk>/review",endpoint,{"actions":{"POST":"reviewReaderProposal"}}),
    path("engagements/<uuid:pk>/batches", endpoint, {"actions":{"GET":"batches", "POST":"createBatch"}}),
    path("batches/<uuid:pk>/receipts", endpoint, {"actions":{"GET":"receipts", "POST":"uploadReceipt"}}),
    path("receipts/<uuid:pk>", endpoint, {"actions":{"GET":"receipt"}}),
    path("receipts/<uuid:pk>/file", endpoint, {"actions":{"GET":"receiptFile"}}),
    path("receipts/<uuid:pk>/copies", endpoint, {"actions":{"POST":"prepareCopy"}}),
    path("receipts/<uuid:pk>/integrity", endpoint, {"actions":{"GET":"integrity"}}),
    path("receipts/<uuid:pk>/readings", endpoint, {"actions":{"GET":"readings", "POST":"reinterpret"}}),
    path("readings/<uuid:pk>/observations", endpoint, {"actions":{"GET":"observations"}}),
    path("observations/<uuid:pk>", endpoint, {"actions":{"GET":"observation"}}),
    path("readings/<uuid:pk>/comparison", endpoint, {"actions":{"GET":"compareReading"}}),
    path("readings/<uuid:pk>/apply", endpoint, {"actions":{"POST":"applyReading"}}),
    path("readers", endpoint, {"actions":{"GET":"readers", "POST":"createReader"}}),
    path("readers/<uuid:pk>", endpoint, {"actions":{"PUT":"toggleReader"}}),
    path("readers/<uuid:pk>/versions", endpoint, {"actions":{"GET":"profiles","POST":"createProfile"}}),
    path("profiles/<uuid:pk>", endpoint, {"actions":{"GET":"profile","PUT":"editProfile"}}),
    path("profiles/<uuid:pk>/transition", endpoint, {"actions":{"POST":"profileTransition"}}),
]
