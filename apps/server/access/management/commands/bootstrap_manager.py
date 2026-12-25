"""Initialize an empty installation via a local interactive terminal only."""
import getpass
import sys

from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from access.services import bootstrap


class Command(BaseCommand):
    help = "Initialize the first manager without echoing credentials."

    def add_arguments(self, parser):
        parser.add_argument("--if-empty", action="store_true", help="Skip an already initialized demo.")

    def handle(self, **options):
        from access.models import Account
        if options["if_empty"] and Account.objects.exists():
            return
        if not sys.stdin.isatty():
            raise CommandError("Run in a local interactive terminal.")
        login = input("Login: ").strip()
        name = input("Display name: ").strip()
        password = getpass.getpass("Temporary password (15–512 characters): ")
        if password != getpass.getpass("Confirm temporary password: "):
            raise CommandError("Passwords do not match.")
        try:
            bootstrap(login, name, password)
        except ValidationError as exc:
            raise CommandError(" ".join(exc.messages)) from None
        self.stdout.write("Manager created. Change the temporary password on first sign-in.")
