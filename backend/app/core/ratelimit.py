"""Sliding-window rate limiter (in-memory; the `RateLimiter` interface is Redis-ready)."""
from __future__ import annotations

import hashlib
import threading
import time
from collections import defaultdict, deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.core.config import settings


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, window: float = 60.0) -> tuple[bool, int]:
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                retry = int(window - (now - q[0])) + 1
                return False, retry
            q.append(now)
            if len(self._hits) > 20000:  # opportunistic cleanup
                for k in [k for k, v in self._hits.items() if not v][:5000]:
                    self._hits.pop(k, None)
        return True, 0

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def _client_key(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    if auth.startswith("Bearer "):
        return "u:" + hashlib.sha256(auth[7:].encode()).hexdigest()[:16]
    fwd = request.headers.get("x-forwarded-for", "")
    ip = fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "anon")
    return "ip:" + ip


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        if not settings.rate_limit_enabled or request.method == "OPTIONS":
            return await call_next(request)
        path = request.url.path
        who = _client_key(request)
        if "/auth/" in path and request.method == "POST":
            bucket, limit = "auth:" + who + (":" + request.client.host if request.client else ""), settings.rate_limit_auth_per_minute
        elif "/ai/" in path:
            bucket, limit = "ai:" + who, settings.rate_limit_ai_per_minute
        else:
            bucket, limit = "api:" + who, settings.rate_limit_per_minute
        ok, retry = limiter.check(bucket, limit)
        if not ok:
            return JSONResponse(
                status_code=429,
                headers={"Retry-After": str(retry)},
                content={"error": {"code": "rate_limited", "message": "Too many requests. Please slow down and try again shortly.", "details": {"retry_after": retry}}},
            )
        return await call_next(request)
