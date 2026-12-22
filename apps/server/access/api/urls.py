from django.urls import path
from .views import endpoint

urlpatterns = [
    path(route, endpoint, {"actions": actions})
    for route, actions in [
        ("auth/csrf", {"GET":"csrf"}),
        ("auth/login", {"POST":"login"}),
        ("auth/session", {"GET":"session"}),
        ("auth/logout", {"POST":"logout"}),
        ("auth/password", {"POST":"changePassword"}),
        ("accounts", {"GET":"listAccounts","POST":"createAccount"}),
        ("accounts/<uuid:pk>", {"PUT":"updateAccount"}),
        ("requests/<uuid:pk>", {"GET":"requestStatus"}),
        ("audit", {"GET":"audit"}),
        ("schema", {"GET":"contract"}),
    ]
]
