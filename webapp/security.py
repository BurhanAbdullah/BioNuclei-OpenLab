"""HTTP hardening shared by the BioNuclei web services.

Two pieces:

* ``SecurityHeadersMiddleware`` adds strict response headers. The API returns JSON
  and files, never pages, so its Content-Security-Policy forbids everything.
* ``RateLimitMiddleware`` limits requests per client address with a token bucket
  kept in memory. It is a first line against bots and resource exhaustion on a
  single small instance. It is not shared between instances.

Client addresses come from the TCP peer. When the service runs behind a proxy that
appends to ``X-Forwarded-For`` (Render does), set ``BIONUCLEI_TRUST_PROXY=1`` so the
last address in that header, the one the proxy itself added, is used instead. Earlier
entries are ignored because a client can write them. Without that setting the whole
header is ignored.
"""
from __future__ import annotations

import math
import os
import threading
import time
from dataclasses import dataclass

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

SECURITY_HEADERS = {
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": "no-store",
}


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Add the strict headers in SECURITY_HEADERS to every response."""

    async def dispatch(self, request: Request, call_next) -> Response:
        """Run the request, then add any missing security header."""
        response = await call_next(request)
        for name, value in SECURITY_HEADERS.items():
            response.headers.setdefault(name, value)
        return response


@dataclass(frozen=True)
class Rule:
    """``capacity`` requests at once, refilled at ``per_minute`` requests per minute."""

    capacity: int
    per_minute: float


def _env_int(name: str, default: int) -> int:
    try:
        return max(1, int(os.getenv(name, str(default))))
    except ValueError:
        return default


DEFAULT_RULES: dict[str, Rule] = {
    # New guest identities are cheap to request and let a client dodge per-user quotas.
    "/guest-session": Rule(_env_int("BIONUCLEI_RATE_GUEST_BURST", 5), _env_int("BIONUCLEI_RATE_GUEST_PER_MIN", 10)),
    # Each upload starts CPU work.
    "/analyze": Rule(_env_int("BIONUCLEI_RATE_ANALYZE_BURST", 4), _env_int("BIONUCLEI_RATE_ANALYZE_PER_MIN", 6)),
    "/predict": Rule(_env_int("BIONUCLEI_RATE_ANALYZE_BURST", 4), _env_int("BIONUCLEI_RATE_ANALYZE_PER_MIN", 6)),
    "/evaluate": Rule(_env_int("BIONUCLEI_RATE_ANALYZE_BURST", 4), _env_int("BIONUCLEI_RATE_ANALYZE_PER_MIN", 6)),
    # Everything else, including progress polling.
    "*": Rule(_env_int("BIONUCLEI_RATE_DEFAULT_BURST", 120), _env_int("BIONUCLEI_RATE_DEFAULT_PER_MIN", 240)),
}
EXEMPT_PATHS = {"/health", "/"}


class TokenBuckets:
    """Token buckets per (client address, rule) kept in memory, with an upper bound on keys."""

    def __init__(self, max_keys: int = 50_000) -> None:
        self._buckets: dict[tuple[str, str], tuple[float, float]] = {}
        self._lock = threading.Lock()
        self._max_keys = max_keys

    def take(self, key: tuple[str, str], rule: Rule, now: float | None = None) -> float:
        """Spend one token. Returns 0 when allowed, else seconds until a token is free."""
        now = time.monotonic() if now is None else now
        rate = rule.per_minute / 60.0
        with self._lock:
            tokens, last = self._buckets.get(key, (float(rule.capacity), now))
            tokens = min(float(rule.capacity), tokens + (now - last) * rate)
            if tokens >= 1.0:
                self._buckets[key] = (tokens - 1.0, now)
                allowed = 0.0
            else:
                self._buckets[key] = (tokens, now)
                allowed = (1.0 - tokens) / rate
            if len(self._buckets) > self._max_keys:
                # Drop the oldest half. Full buckets carry no state worth keeping.
                for stale in sorted(self._buckets, key=lambda k: self._buckets[k][1])[: self._max_keys // 2]:
                    self._buckets.pop(stale, None)
        return allowed


def _trust_proxy() -> bool:
    """Trust X-Forwarded-For when told to, or on Render, where every request passes Render's proxy.

    Without this on Render, every visitor would share the proxy's address and one rate-limit budget.
    Set BIONUCLEI_TRUST_PROXY=0 to turn it off explicitly.
    """
    setting = os.getenv("BIONUCLEI_TRUST_PROXY")
    if setting is not None:
        return setting == "1"
    return os.getenv("RENDER") == "true"


def client_address(request: Request) -> str:
    """Address used for rate limiting. See the module docstring for proxy handling."""
    if _trust_proxy():
        forwarded = request.headers.get("x-forwarded-for", "")
        last = forwarded.split(",")[-1].strip()
        if last:
            return last
    return request.client.host if request.client else "unknown"


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Refuse requests over the per-address budget with HTTP 429 and Retry-After."""

    def __init__(self, app, rules: dict[str, Rule] | None = None, buckets: TokenBuckets | None = None) -> None:
        super().__init__(app)
        self.rules = rules or DEFAULT_RULES
        self.buckets = buckets or TokenBuckets()

    async def dispatch(self, request: Request, call_next) -> Response:
        """Spend a token for this address and rule, or answer 429."""
        path = request.url.path
        if request.method == "OPTIONS" or path in EXEMPT_PATHS or os.getenv("BIONUCLEI_RATE_LIMIT") == "off":
            return await call_next(request)
        name = path if path in self.rules else "*"
        wait = self.buckets.take((client_address(request), name), self.rules[name])
        if wait > 0:
            return JSONResponse(
                {"detail": "Too many requests from this address. Wait a moment and try again."},
                status_code=429,
                headers={"Retry-After": str(max(1, math.ceil(wait)))},
            )
        return await call_next(request)


class BodySizeLimitMiddleware(BaseHTTPMiddleware):
    """Refuse a request whose declared body is larger than the limit, before reading it."""

    def __init__(self, app, max_bytes: int) -> None:
        super().__init__(app)
        self.max_bytes = max_bytes

    async def dispatch(self, request: Request, call_next) -> Response:
        """Answer 413 when Content-Length is over the limit, 400 when it is not a number."""
        declared = request.headers.get("content-length")
        if declared is not None:
            try:
                too_big = int(declared) > self.max_bytes
            except ValueError:
                return JSONResponse({"detail": "Invalid Content-Length header."}, status_code=400)
            if too_big:
                return JSONResponse(
                    {"detail": f"The upload is larger than this server accepts ({self.max_bytes // 2**20} MiB)."},
                    status_code=413,
                )
        return await call_next(request)


class _BodyRefused(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status, self.detail = status, detail


class BodyStreamGuardMiddleware:
    """Count the body as it arrives and stop it at the limit or the deadline.

    BodySizeLimitMiddleware only sees the size a client declares. A body sent without Content-Length
    (chunked) would otherwise be parsed, and its file part written to disk, without a limit; and a body
    sent very slowly would hold an upload slot as long as the client liked. This guard answers 413 as soon
    as more than max_bytes arrive, and 408 when the body is not complete within deadline_s. FastAPI turns
    errors raised while it parses a form into a 400, so the guard replaces whatever the app answers.
    """

    def __init__(self, app, max_bytes: int, deadline_s: float) -> None:
        self.app = app
        self.max_bytes = max_bytes
        self.deadline_s = deadline_s

    async def __call__(self, scope, receive, send):
        """Pass the request on with a receive that counts bytes and keeps the deadline."""
        if scope.get("type") != "http" or scope.get("method") not in {"POST", "PUT", "PATCH"}:
            return await self.app(scope, receive, send)
        import asyncio

        loop = asyncio.get_running_loop()
        end = loop.time() + self.deadline_s
        state = {"seen": 0, "refused": None, "started": False, "done": False}

        async def guarded_receive():
            if state["refused"] is not None:
                raise state["refused"]
            if state["done"]:
                return await receive()
            left = end - loop.time()
            try:
                if left <= 0:
                    raise asyncio.TimeoutError
                message = await asyncio.wait_for(receive(), left)
            except asyncio.TimeoutError:
                state["refused"] = _BodyRefused(408, f"The upload did not arrive within {int(self.deadline_s)} s. Check the connection and try again.")
                raise state["refused"] from None
            if message.get("type") == "http.request":
                state["seen"] += len(message.get("body", b""))
                if state["seen"] > self.max_bytes:
                    state["refused"] = _BodyRefused(413, f"The upload is larger than this server accepts ({self.max_bytes // 2**20} MiB).")
                    raise state["refused"]
                if not message.get("more_body", False):
                    state["done"] = True
            return message

        async def guarded_send(message):
            if state["refused"] is not None:
                return  # the app's own answer (often a 400 from form parsing) is replaced below
            if message.get("type") == "http.response.start":
                state["started"] = True
            await send(message)

        try:
            await self.app(scope, guarded_receive, guarded_send)
        except _BodyRefused:
            pass
        except Exception:
            if state["refused"] is None:
                raise
        refused = state["refused"]
        if refused is not None and not state["started"]:
            response = JSONResponse({"detail": refused.detail}, status_code=refused.status, headers={"Connection": "close"})
            await response(scope, receive, send)


class UploadGateMiddleware:
    """Refuse uploads before their body is read when the server cannot take them.

    Two rules protect memory under a burst of simultaneous uploads:
    1. When `server_full()` says the job queue is full, answer 429 at once.
    2. At most `max_inflight` upload bodies are received at the same time.
       Any further upload gets 429 at once instead of waiting with its body buffered.
    Both answers carry Retry-After, so browsers and scripts know when to try again.
    """

    def __init__(self, app, paths: tuple[str, ...], max_inflight: int, server_full=None) -> None:
        self.app = app
        self.paths = paths
        self.max_inflight = max(1, max_inflight)
        self.server_full = server_full
        self.inflight = 0

    async def __call__(self, scope, receive, send):
        """Pass the request on, or answer 429 before its body is read."""
        if scope.get("type") != "http" or scope.get("method") != "POST" or scope.get("path") not in self.paths:
            return await self.app(scope, receive, send)
        reason = None
        if self.server_full is not None:
            try:
                if self.server_full():
                    reason = "The server is busy with other analyses. Try again in a minute."
            except Exception:  # a failed check must not open the gate
                reason = "The server is busy. Try again in a minute."
        if reason is None and self.inflight >= self.max_inflight:
            reason = "Too many uploads are arriving at once. Try again in a minute."
        if reason is not None:
            response = JSONResponse({"detail": reason}, status_code=429, headers={"Retry-After": "60"})
            return await response(scope, receive, send)
        self.inflight += 1
        try:
            return await self.app(scope, receive, send)
        finally:
            self.inflight -= 1


def harden(app, max_body_bytes: int, upload_paths: tuple[str, ...] = (), server_full=None) -> None:
    """Install the middlewares. Starlette runs the last added first, so size and rate checks run before the app."""
    if upload_paths:  # added first, so it runs inside the security headers and its 429 carries them
        app.add_middleware(UploadGateMiddleware, paths=upload_paths,
                           max_inflight=_env_int("BIONUCLEI_MAX_INFLIGHT_UPLOADS", 4), server_full=server_full)
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=max_body_bytes)
    app.add_middleware(RateLimitMiddleware)
    # Outermost: counts the bytes that actually arrive, which also covers bodies without Content-Length.
    app.add_middleware(BodyStreamGuardMiddleware, max_bytes=max_body_bytes,
                       deadline_s=float(_env_int("BIONUCLEI_UPLOAD_DEADLINE_SECONDS", 120)))
