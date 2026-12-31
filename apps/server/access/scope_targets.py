"""Value objects embedded in the append-only scope row. Never resolve names."""
from dataclasses import dataclass
from ipaddress import ip_network
import re
from unicodedata import normalize


def network(text, *, strict=True):
    if not isinstance(text, str) or "%" in text:
        raise ValueError
    _, slash, prefix = text.partition("/")
    if slash and not (prefix.isascii() and prefix.isdecimal()):
        raise ValueError
    net = ip_network(text, strict=strict)
    # A mapped IPv4 address must obey exactly the same exclusions as its IPv4 form.
    if net.version == 6 and net.prefixlen >= 96 and net.network_address.ipv4_mapped:
        return ip_network((net.network_address.ipv4_mapped, net.prefixlen - 96))
    return net


def numeric_label(label):
    # Never silently downgrade a malformed network to an opaque business label.
    if not isinstance(label, str) or not label.strip():
        raise ValueError
    try:
        return network(label)
    except ValueError:
        compact = "".join(normalize("NFKC", label).split())
        if (re.search(r"(?:\d+\.){2,}|\d+\.\*|::|(?:[0-9a-fA-F]{1,4}:){2,}", compact)
                or re.fullmatch(r"\d+(?:\.\d+)?(?:/\d+|:\d+)?", compact)):
            raise ValueError from None
        return None


def validate_labels(labels):
    for label in labels:
        numeric_label(label)


@dataclass(frozen=True)
class ScopeTarget:
    limit: str
    address: str
    ports: tuple[int, ...]

    @classmethod
    def parse(cls, data, limits, exclusions):
        if not isinstance(data, dict) or set(data) != {"limit", "address", "ports"}:
            raise ValueError
        label, address, ports = data["limit"], data["address"], data["ports"]
        if not isinstance(label, str) or label not in limits:
            raise ValueError
        if (not isinstance(ports, list) or not 1 <= len(ports) <= 500
                or any(type(p) is not int or not 1 <= p <= 65535 for p in ports)
                or len(set(ports)) != len(ports)):
            raise ValueError
        if not isinstance(address, str) or len(address) > 49:
            raise ValueError
        net = network(address)
        first = net.network_address
        # At most 256 addresses. At that width the special ranges are aligned
        # with or larger than the target, and a range containing zero starts there.
        if (net.num_addresses > 256 or first.is_unspecified or first.is_loopback
                or first.is_link_local or first.is_multicast):
            raise ValueError
        bound = numeric_label(label)
        if bound is not None:
            if net.version != bound.version or not net.subnet_of(bound):
                raise ValueError
        if any(block and net.overlaps(block) for block in map(numeric_label, exclusions)):
            raise ValueError
        return cls(label, address, tuple(ports))
