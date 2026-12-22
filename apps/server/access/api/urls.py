from django.urls import path
from .views import endpoint

urlpatterns = [
    path(route, endpoint, {"actions": actions})
    for route, actions in [
        ("preferences", {"GET":"preferences", "PUT":"saveLayout"}),
        ("engagements/<uuid:pk>/workspace", {"GET":"workspace"}),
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
        ("clients", {"GET":"listClients", "POST":"createClient"}),
        ("clients/<uuid:pk>", {"PUT":"updateClient"}),
        ("clients/<uuid:pk>/authorizations", {"GET":"grants", "POST":"grant"}),
        ("authorizations/<uuid:pk>/revoke", {"POST":"revoke"}),
        ("clients/<uuid:pk>/engagements", {"POST":"createEngagement"}),
        ("engagements", {"GET":"listEngagements"}),
        ("engagements/<uuid:pk>/tasks", {"GET":"tasks", "POST":"createTask"}),
        ("tasks/<uuid:pk>", {"GET":"task", "PUT":"replaceTask"}),
        ("tasks/<uuid:pk>/sample", {"POST":"startSample"}),
        ("tasks/<uuid:pk>/monitor", {"GET":"monitor"}),
        ("tasks/<uuid:pk>/actions", {"POST":"taskAction"}),
        ("operations/<uuid:pk>/actions", {"POST":"operationAction"}),
        ("operations/<uuid:pk>/attempts", {"GET":"attempts"}),
        ("jobs/<uuid:pk>", {"GET":"job"}),
        ("jobs/<uuid:pk>/events", {"GET":"events"}),
        ("engagements/<uuid:pk>", {"GET":"engagement", "PUT":"editEngagement"}),
        ("engagements/<uuid:pk>/scope", {"GET":"scope"}),
        ("engagements/<uuid:pk>/scopes", {"POST":"addScope"}),
        ("engagements/<uuid:pk>/assignments", {"GET":"assignments", "POST":"assign"}),
        ("engagements/<uuid:pk>/activate", {"POST":"activate"}),
        ("engagements/<uuid:pk>/cancel", {"POST":"cancelEngagement"}),
    ]
]
