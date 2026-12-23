"""Security for the local bridge: host and origin checks, pairing and sessions.

Threats handled here:
- Another website in the same browser calling the runtime. Only listed origins get
  CORS and Private Network Access approval, every write needs a JSON body (so a
  preflight happens), and every tool call needs a session token from pairing.
- DNS rebinding. Only Host headers naming the loopback address and our port pass.
- Guessing the pairing code. Codes have about 60 bits, are compared in constant
  time, rotate after use, after 5 failed tries, and after 10 minutes.
- A stolen token. Tokens live only in memory, expire after 12 hours, are bound to
  the origin that paired, and are stored as SHA-256 hashes.
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
from dataclasses import dataclass, field

CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"  # no 0/O, 1/I/L
CODE_GROUPS, CODE_GROUP_LEN = 3, 4
CODE_TTL_S = 600
MAX_FAILED_TRIES = 5
TOKEN_TTL_S = 12 * 3600
PUBLIC_ORIGIN = "https://burhanabdullah.github.io"


def new_pairing_code() -> str:
    return "-".join("".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_GROUP_LEN)) for _ in range(CODE_GROUPS))


def normalise_code(text: str) -> str:
    return "".join(ch for ch in str(text).upper() if ch.isalnum())


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@dataclass
class Session:
    origin: str | None
    expires: float
    created: float = field(default_factory=time.time)


class Pairing:
    """Pairing codes and session tokens, in memory only."""

    def __init__(self, on_new_code=None, clock=time.time):
        self._lock = threading.Lock()
        self._clock = clock
        self._sessions: dict[str, Session] = {}
        self._on_new_code = on_new_code or (lambda code, reason: None)
        self._rotate("start")

    def _rotate(self, reason: str) -> None:
        self._code = new_pairing_code()
        self._code_expires = self._clock() + CODE_TTL_S
        self._failed = 0
        self._on_new_code(self._code, reason)

    @property
    def code(self) -> str:
        with self._lock:
            if self._clock() > self._code_expires:
                self._rotate("expired")
            return self._code

    def pair(self, supplied: str, origin: str | None) -> str | None:
        """Return a session token for the right code, else None. The code rotates after use."""
        with self._lock:
            if self._clock() > self._code_expires:
                self._rotate("expired")
                return None
            if not hmac.compare_digest(normalise_code(supplied).encode(), normalise_code(self._code).encode()):
                self._failed += 1
                if self._failed >= MAX_FAILED_TRIES:
                    self._rotate("too many failed tries")
                return None
            token = secrets.token_urlsafe(32)
            self._sessions[_hash(token)] = Session(origin, self._clock() + TOKEN_TTL_S)
            self._rotate("used")
            return token

    def check(self, token: str | None, origin: str | None) -> bool:
        if not token:
            return False
        with self._lock:
            now = self._clock()
            for key in [k for k, s in self._sessions.items() if s.expires < now]:
                del self._sessions[key]
            s = self._sessions.get(_hash(token))
            return bool(s) and s.origin == origin

    def revoke(self, token: str) -> None:
        with self._lock:
            self._sessions.pop(_hash(token), None)

    @property
    def active_sessions(self) -> int:
        with self._lock:
            return sum(1 for s in self._sessions.values() if s.expires >= self._clock())


def allowed_hosts(port: int) -> set[str]:
    return {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"}


def origin_allowed(origin: str | None, allowed: set[str]) -> bool:
    """No Origin header means a non-browser client (curl, scripts), which still needs a token."""
    return origin is None or origin in allowed
