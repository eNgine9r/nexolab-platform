"""Verify the optional local gateway assertion, never Google/browser credentials."""

from __future__ import annotations

import base64
import json
import os
import re
import stat
import time
from dataclasses import dataclass
from uuid import UUID

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey


SESSION_AUDIENCE = "urn:nexolab:google-session"
REFRESH_AUDIENCE = "urn:nexolab:google-refresh"
SOCKET_AUDIENCE = "urn:nexolab:google-socket"
DEVICE_AUDIENCE = "urn:nexolab:google-device"
ASSERTION_HEADER = "X-Nexolab-Google-Assertion"
_MAX_CONFIG_BYTES = 64 * 1024
_SUBJECT = re.compile(r"[0-9]{1,255}")


class GoogleBridgeError(RuntimeError):
    code = "google_bridge_error"


class GoogleBridgeUnavailableError(GoogleBridgeError):
    code = "google_bridge_unavailable"


class InvalidGoogleAssertionError(GoogleBridgeError):
    code = "invalid_google_assertion"


class GoogleAccessDeniedError(GoogleBridgeError):
    code = "google_access_denied"


@dataclass(frozen=True, slots=True)
class GoogleBinding:
    account_id: str
    assertion_id: str


def _unique_object(items: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("duplicate JSON key")
    return result


def _read_config(path: str | None) -> tuple[Ed25519PublicKey, dict[str, str]]:
    # Reload the allowlist on each exchange and refresh so removal takes effect
    # across workers without making LAN startup depend on the optional bridge.
    if not path or not os.path.isabs(path) or os.name != "posix":
        raise ValueError("absolute bridge path required")
    descriptor = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(descriptor, "rb") as stream:
        info = os.fstat(stream.fileno())
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_uid not in (0, os.geteuid())
            or info.st_mode & 0o022
        ):
            raise ValueError("unsafe bridge file")
        raw = stream.read(_MAX_CONFIG_BYTES + 1)
    if len(raw) > _MAX_CONFIG_BYTES:
        raise ValueError("bridge file too large")
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_object)
    if not isinstance(data, dict) or set(data) != {"public_key", "bindings"}:
        raise ValueError("invalid bridge config")
    bindings = data["bindings"]
    if not isinstance(bindings, dict) or not 1 <= len(bindings) <= 256:
        raise ValueError("invalid bridge bindings")
    for subject, account in bindings.items():
        if (
            not _SUBJECT.fullmatch(subject)
            or not isinstance(account, str)
            or str(UUID(account)) != account
        ):
            raise ValueError("invalid bridge binding")
    if len(set(bindings.values())) != len(bindings):
        raise ValueError("ambiguous bridge binding")
    pem = data["public_key"]
    if not isinstance(pem, str):
        raise ValueError("missing gateway key")
    key = serialization.load_pem_public_key(pem.encode("ascii"))
    if not isinstance(key, Ed25519PublicKey):
        raise ValueError("unexpected gateway key type")
    canonical = key.public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ).decode("ascii")
    if pem.replace("\r\n", "\n") not in (canonical, canonical.rstrip("\n")):
        raise ValueError("expected a single public key")
    return key, bindings


def read_google_bindings(path: str | None) -> frozenset[str]:
    """Local accounts the bridge currently binds. Unavailable config binds none."""

    try:
        _, bindings = _read_config(path)
    except (OSError, ValueError, TypeError, RecursionError, UnsupportedAlgorithm):
        raise GoogleBridgeUnavailableError() from None
    return frozenset(bindings.values())


def _segment(encoded: str) -> bytes:
    raw = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
    if base64.urlsafe_b64encode(raw).rstrip(b"=") != encoded.encode("ascii"):
        raise ValueError("non-canonical JWT segment")
    return raw


def verify_google_assertion(
    path: str | None, assertion: str, *, audience: str
) -> GoogleBinding:
    try:
        key, bindings = _read_config(path)
    except (OSError, ValueError, TypeError, RecursionError, UnsupportedAlgorithm):
        raise GoogleBridgeUnavailableError() from None
    try:
        if not 1 <= len(assertion) <= 2048 or not assertion.isascii():
            raise ValueError("invalid assertion size")
        header, payload, signature = assertion.split(".")
        # Fixed algorithm and key. No token-selected key, URL or algorithm.
        key.verify(_segment(signature), f"{header}.{payload}".encode("ascii"))
        if json.loads(_segment(header).decode(), object_pairs_hook=_unique_object) != {
            "alg": "EdDSA",
            "typ": "JWT",
        }:
            raise ValueError("unexpected JWT header")
        claims = json.loads(_segment(payload).decode(), object_pairs_hook=_unique_object)
        if not isinstance(claims, dict) or set(claims) != {
            "iss", "aud", "sub", "jti", "iat", "exp"
        }:
            raise ValueError("invalid claim set")
        subject, assertion_id = claims["sub"], claims["jti"]
        issued, expires = claims["iat"], claims["exp"]
        if (
            claims["iss"] != "urn:nexolab:google-gateway"
            or claims["aud"] != audience
            or not isinstance(subject, str)
            or not _SUBJECT.fullmatch(subject)
            or not isinstance(assertion_id, str)
            or str(UUID(assertion_id, version=4)) != assertion_id
            or type(issued) is not int
            or type(expires) is not int
            or not issued <= time.time() < expires <= issued + 30
        ):
            raise ValueError("invalid assertion claims")
    except (ValueError, TypeError, RecursionError, InvalidSignature):
        raise InvalidGoogleAssertionError() from None
    if subject not in bindings:
        raise GoogleAccessDeniedError()
    return GoogleBinding(bindings[subject], assertion_id)
