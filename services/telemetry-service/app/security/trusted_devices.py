"""Policy and wire helpers for remembered browsers (#2505, ADR 0015).

Nothing here reads the database. A remembered browser is proven only by the
rotating secret in its host-only cookie. The address, the network and the
User-Agent are never evidence of identity: the User-Agent only labels a row
in the operator's own device list.
"""

from __future__ import annotations

import hashlib
import re
import threading
import time
from collections import OrderedDict, deque
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import urlsplit
from uuid import UUID

DEVICE_COOKIE = "__Host-nexolab_device"
PASSWORD_METHOD = "password"
GOOGLE_METHOD = "google"
RESTORED_METHOD = "trusted_device"
EXPLICIT_METHODS = frozenset({PASSWORD_METHOD, GOOGLE_METHOD})

_COOKIE_VERSION = "v1"
_SECRET = re.compile(r"[A-Za-z0-9_-]{43,128}")
_COOKIE_ATTRIBUTES = "Path=/; Secure; HttpOnly; SameSite=Strict"
_DAY_SECONDS = 86_400


@dataclass(frozen=True, slots=True)
class TrustedDevicePolicy:
    """Server-side limits. `trust_seconds == 0` keeps the feature off."""

    trust_seconds: int = 0
    retention_seconds: int = 90 * _DAY_SECONDS
    not_before: datetime | None = None
    enrollment_window_seconds: int = 900

    def __post_init__(self) -> None:
        if self.trust_seconds < 0 or 0 < self.trust_seconds < _DAY_SECONDS:
            raise ValueError("trusted device lifetime must be 0 or at least one day")
        if self.trust_seconds > 30 * _DAY_SECONDS:
            raise ValueError("trusted device lifetime must not exceed 30 days")
        if self.not_before is not None and self.not_before.tzinfo is None:
            raise ValueError("trusted device floor must be timezone-aware")

    @property
    def enabled(self) -> bool:
        return self.trust_seconds > 0

    @property
    def trust_days(self) -> int:
        return self.trust_seconds // _DAY_SECONDS

    @classmethod
    def from_environment(cls) -> "TrustedDevicePolicy":
        from app.security.local_config import LocalAuthSettings

        settings = LocalAuthSettings()
        return cls(
            trust_seconds=settings.auth_local_trusted_device_seconds,
            retention_seconds=settings.auth_local_trusted_device_retention_seconds,
            not_before=settings.auth_local_trusted_device_not_before,
        )


@dataclass(frozen=True, slots=True)
class TrustedDeviceGrant:
    """A secret to hand to the browser once, as a cookie, and never to store."""

    device_id: str
    cookie_value: str
    expires_at: datetime


def secure_origin(values: Sequence[str], host: str | None) -> str | None:
    """Return the browser origin when it is HTTPS and is the address served.

    The browser sets both headers, and page script cannot forge either. A
    plain-HTTP entry, another site, or a proxy that hides the port all fail
    closed: no secret is issued or accepted there.
    """

    if len(values) != 1 or host is None:
        return None
    raw = values[0]
    if not 1 <= len(raw) <= 255 or not raw.isascii() or raw != raw.strip():
        return None
    try:
        parts = urlsplit(raw)
        port = parts.port
    except ValueError:
        return None
    if (
        parts.scheme != "https"
        or not parts.hostname
        or parts.username is not None
        or parts.password is not None
        or parts.path
        or parts.query
        or parts.fragment
    ):
        return None
    hostname = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
    canonical = f"https://{hostname}" + ("" if port in (None, 443) else f":{port}")
    if canonical != raw:
        return None
    served = host.strip().lower()
    if served.endswith(":443"):
        served = served[:-4]
    return raw if served == canonical[len("https://") :] else None


def same_origin_fetch(site: str | None) -> bool:
    """Browsers that send Fetch Metadata must report a same-origin request."""

    return site is None or site == "same-origin"


def device_reference(device_id: str) -> str:
    """Stable, non-reversible name of a device for the audit log."""

    digest = hashlib.sha256(b"nexolab-trusted-device-reference-v1\0" + device_id.encode("utf-8"))
    return "td-" + digest.hexdigest()[:32]


def encode_device_cookie(device_id: str, secret: str) -> str:
    return f"{_COOKIE_VERSION}.{device_id}.{secret}"


def read_device_cookie(cookie_headers: Sequence[str]) -> tuple[str, str] | None:
    """Return `(device_id, secret)` from exactly one well-formed cookie."""

    found: list[str] = []
    for header in cookie_headers:
        for item in header.split(";"):
            name, separator, value = item.strip().partition("=")
            if separator and name == DEVICE_COOKIE:
                found.append(value)
    if len(found) != 1:
        return None
    version, _, rest = found[0].partition(".")
    device_id, _, secret = rest.partition(".")
    if version != _COOKIE_VERSION or not _SECRET.fullmatch(secret):
        return None
    try:
        if str(UUID(device_id)) != device_id:
            return None
    except ValueError:
        return None
    return device_id, secret


def device_cookie_presented(cookie_headers: Sequence[str]) -> bool:
    return any(
        item.strip().partition("=")[0] == DEVICE_COOKIE
        for header in cookie_headers
        for item in header.split(";")
    )


def set_device_cookie(grant: TrustedDeviceGrant, now: datetime) -> str:
    max_age = max(1, int((grant.expires_at - now).total_seconds()))
    return f"{DEVICE_COOKIE}={grant.cookie_value}; Max-Age={max_age}; {_COOKIE_ATTRIBUTES}"


def clear_device_cookie() -> str:
    return f"{DEVICE_COOKIE}=; Max-Age=0; {_COOKIE_ATTRIBUTES}"


_BROWSERS: tuple[tuple[str, str], ...] = (
    ("Edg/", "Edge"),
    ("EdgA/", "Edge"),
    ("EdgiOS/", "Edge"),
    ("OPR/", "Opera"),
    ("SamsungBrowser/", "Samsung Internet"),
    ("YaBrowser/", "Yandex Browser"),
    ("FxiOS/", "Firefox"),
    ("Firefox/", "Firefox"),
    ("CriOS/", "Chrome"),
    ("Chrome/", "Chrome"),
    ("Chromium/", "Chromium"),
    ("Safari/", "Safari"),
)
_PLATFORMS: tuple[tuple[str, str], ...] = (
    ("Windows", "Windows"),
    ("Android", "Android"),
    ("iPhone", "iOS"),
    ("iPad", "iPadOS"),
    ("CrOS", "ChromeOS"),
    ("Macintosh", "macOS"),
    ("Mac OS X", "macOS"),
    ("Linux", "Linux"),
)


def device_label(user_agent: str | None) -> tuple[str | None, str | None]:
    """Coarse browser and system names for the device list. Display only."""

    if not user_agent:
        return None, None
    text = user_agent[:512]
    browser = next((label for token, label in _BROWSERS if token in text), None)
    platform = next((label for token, label in _PLATFORMS if token in text), None)
    return browser, platform


class AttemptLimiter:
    """Bounded in-process limit on failed restore attempts.

    Every worker keeps its own counters, so the effective limit is per worker.
    The secret has 256 bits or more: the limit bounds noise and log volume
    and is not what makes guessing infeasible.
    """

    def __init__(
        self,
        *,
        limit: int,
        window_seconds: float,
        max_keys: int = 2_048,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if limit < 1 or window_seconds <= 0 or max_keys < 1:
            raise ValueError("invalid limiter configuration")
        self._limit = limit
        self._window = window_seconds
        self._max_keys = max_keys
        self._clock = clock
        self._lock = threading.Lock()
        self._failures: OrderedDict[str, deque[float]] = OrderedDict()

    def retry_after(self, key: str) -> int:
        """Seconds to wait before the next attempt, or 0 when one is allowed."""

        now = self._clock()
        with self._lock:
            entries = self._failures.get(key)
            if entries is None:
                return 0
            self._drop_old(entries, now)
            if not entries:
                del self._failures[key]
                return 0
            if len(entries) < self._limit:
                return 0
            return max(1, int(entries[0] + self._window - now) + 1)

    def record_failure(self, key: str) -> None:
        now = self._clock()
        with self._lock:
            entries = self._failures.pop(key, None) or deque()
            self._drop_old(entries, now)
            entries.append(now)
            self._failures[key] = entries
            while len(self._failures) > self._max_keys:
                self._failures.popitem(last=False)

    def _drop_old(self, entries: deque[float], now: float) -> None:
        while entries and entries[0] <= now - self._window:
            entries.popleft()
