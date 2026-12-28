"""Bounded file streams for the archive worker. The web API never receives a key."""
from hashlib import sha256

from nacl.bindings.crypto_secretstream import (
    crypto_secretstream_xchacha20poly1305_ABYTES as OVERHEAD,
    crypto_secretstream_xchacha20poly1305_HEADERBYTES as HEADER,
    crypto_secretstream_xchacha20poly1305_TAG_FINAL as FINAL,
    crypto_secretstream_xchacha20poly1305_TAG_MESSAGE as MESSAGE,
    crypto_secretstream_xchacha20poly1305_init_pull as init_pull,
    crypto_secretstream_xchacha20poly1305_init_push as init_push,
    crypto_secretstream_xchacha20poly1305_pull as pull,
    crypto_secretstream_xchacha20poly1305_push as push,
    crypto_secretstream_xchacha20poly1305_state as State,
)
from nacl.exceptions import CryptoError

BLOCK = 1024 * 1024


def context(member):
    """Bind records to their intended role even if an attacker renames files."""
    return b"kashif-local-2/" + member.encode("ascii")


def encrypt(source, path, key, member, budget=None):
    """Stream directly from a pipe or vault file. No plaintext staging file."""
    state = State()
    digest = sha256()
    size = 0
    ad = context(member)
    def write(output, data):
        if budget is not None:
            budget.consume(len(data))
        output.write(data)
    with path.open("xb") as out:
        write(out, init_push(state, key))
        while True:
            block = source.read(BLOCK)
            digest.update(block)
            size += len(block)
            record = push(state, block, ad, MESSAGE if block else FINAL)
            write(out, len(record).to_bytes(4,"big"))
            write(out, record)
            if not block:
                break
    return dict(size=size,sha256=digest.hexdigest())


def decrypt(path, key, member, output=None):
    """Authenticate each record and require one terminal record at exact EOF."""
    state = State()
    digest = sha256()
    size = 0
    ad = context(member)
    with path.open("rb") as source:
        try:
            header = source.read(HEADER)
            if len(header)!=HEADER:
                raise ValueError("Incomplete header")
            init_pull(state, header, key)
            while True:
                prefix = source.read(4)
                length = int.from_bytes(prefix, "big")
                if len(prefix)!=4 or not OVERHEAD <= length <= BLOCK+OVERHEAD:
                    raise ValueError("Invalid archive record")
                record = source.read(length)
                if len(record)!=length:
                    raise ValueError("Incomplete archive record")
                block, tag = pull(state, record, ad)
                if tag==FINAL:
                    if block or source.read(1):
                        raise ValueError("Invalid end of stream")
                    break
                if tag!=MESSAGE or not block:
                    raise ValueError("Unexpected archive record")
                if output is not None:
                    output.write(block)
                digest.update(block)
                size += len(block)
        except CryptoError as exc:
            raise ValueError("Archive authentication failed") from exc
    return dict(size=size,sha256=digest.hexdigest())
