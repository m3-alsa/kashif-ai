from django.apps import AppConfig


class AccessConfig(AppConfig):
    name = "access"

    def ready(self):
        # D03 commits last_login, the session generation and version in one update.
        from django.contrib.auth.signals import user_logged_in
        user_logged_in.disconnect(dispatch_uid="update_last_login")
