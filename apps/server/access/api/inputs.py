"""Strict JSON inputs. Avoid DRF's implicit string/boolean coercion on account changes."""
import json
from uuid import UUID

from django.core.exceptions import RequestDataTooBig
from rest_framework import serializers
from access.models import Account
from access.services import Denied


class Credentials(serializers.Serializer):
    login = serializers.CharField(max_length=150)
    password = serializers.CharField(max_length=512, trim_whitespace=False, write_only=True)


class PasswordChange(serializers.Serializer):
    current = serializers.CharField(max_length=512, trim_whitespace=False, write_only=True)
    replacement = serializers.CharField(max_length=512, trim_whitespace=False, write_only=True)


class Contacts(serializers.Serializer):
    """Omitted fields stay unchanged on edit. An empty string explicitly clears the field."""
    phone = serializers.RegexField(r"\A\+?[0-9][0-9 ().-]*[0-9]\Z", max_length=32,
                                   required=False, allow_blank=True)
    email = serializers.EmailField(max_length=254, required=False, allow_blank=True)
    digital_address = serializers.RegexField(r"\A[^\x00-\x1f\x7f]+\Z", max_length=180,
                                             required=False, allow_blank=True)

    def validate_phone(self, value):
        if value and not 7 <= sum(c.isdigit() for c in value) <= 15:
            raise serializers.ValidationError("Expected 7 to 15 digits.")
        return value


class NewAccount(Contacts):
    login = serializers.CharField(max_length=150)
    display_name = serializers.CharField(max_length=180)
    role = serializers.ChoiceField(choices=Account.Role.choices)
    temporary_password = serializers.CharField(max_length=512, trim_whitespace=False, write_only=True)


class AccountChange(Contacts):
    display_name = serializers.CharField(max_length=180)
    is_active = serializers.BooleanField()
    reason = serializers.CharField(max_length=4000)


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError
    return result


def json_body(request, *, allow_empty=False):
    """Apply the same size, content and duplicate-key policy to nested contracts."""
    try:
        if allow_empty and not request.body:
            return {}
        if request.content_type != "application/json":
            raise Denied("unsupported_format",415)
        data = json.loads(request.body.decode("utf8"), object_pairs_hook=unique_object)
    except RequestDataTooBig:
        raise Denied("too_large",413) from None
    except (ValueError,RecursionError):
        raise Denied("invalid",400) from None
    if not isinstance(data, dict):
        raise Denied("invalid", 422)
    return data


def payload(request, action, schema=None):
    schema = schema or {"login":Credentials, "changePassword":PasswordChange,
              "createAccount":NewAccount, "updateAccount":AccountChange}.get(action)
    data = json_body(request, allow_empty=not schema)
    if not schema:
        if data != {}:
            raise Denied("invalid",422)
        return {}
    form = schema(data=data)
    if not isinstance(data,dict) or set(data) - set(form.fields):
        raise Denied("invalid",422)
    for name,value in data.items():
        field = form.fields[name]
        if isinstance(field, serializers.ListField):
            if not isinstance(value, list) or len(value) > 500:
                raise Denied("invalid", 422, field=name)
            if isinstance(field.child, serializers.DictField):
                # Nested objects retain their JSON types for domain validation.
                continue
            try:
                if any(not isinstance(item, str) or "\x00" in item or not item.encode("utf8") for item in value):
                    raise Denied("invalid", 422, field=name)
            except UnicodeError:
                raise Denied("invalid", 422, field=name) from None
            continue
        expected = bool if isinstance(field, serializers.BooleanField) else str
        if isinstance(field, serializers.IntegerField):
            expected = int
        if type(value) is not expected or (expected is str and "\x00" in value):
            raise Denied("invalid",422,field=name)
        if expected is str:
            try:
                value.encode("utf8")
            except UnicodeError:
                raise Denied("invalid",422,field=name) from None
    if not form.is_valid():
        raise Denied("invalid",422,field=next(iter(form.errors)))
    return form.validated_data


def identifier(request, header):
    try:
        return UUID(request.headers.get(header,""))
    except ValueError:
        raise Denied("invalid",400) from None


def number(value, maximum):
    if not value.isascii() or not value.isdigit() or len(value)>16 or not 1<=int(value)<=maximum:
        raise Denied("invalid",400)
    return int(value)
