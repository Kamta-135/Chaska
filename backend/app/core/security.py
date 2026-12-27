"""Password hashing (local auth), JWT helpers, OTP store and webhook signature helpers."""
from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt

from app.core.config import settings
from app.core.errors import unauthorized


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8")[:72], bcrypt.gensalt(rounds=10)).decode("utf-8")


def verify_password(password: str, hashed: str | None) -> bool:
    if not hashed:
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8")[:72], hashed.encode("utf-8"))
    except ValueError:
        return False


def create_access_token(user_id: uuid.UUID, role: str, minutes: int | None = None) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=minutes or settings.jwt_expires_minutes)).timestamp()),
        "iss": "chaska",
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_local_token(token: str) -> dict:
    try:
        return jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm], issuer="chaska")
    except jwt.ExpiredSignatureError:
        raise unauthorized("Your session has expired. Please sign in again.", "token_expired")
    except jwt.PyJWTError:
        raise unauthorized("Invalid session. Please sign in again.", "invalid_token")


_jwks_client = None


def decode_supabase_token(token: str) -> dict:
    """Verify a Supabase Auth access token (HS256 shared secret, or asymmetric keys via JWKS)."""
    global _jwks_client
    try:
        if settings.supabase_jwt_secret:
            return jwt.decode(token, settings.supabase_jwt_secret, algorithms=["HS256"], audience="authenticated")
        if _jwks_client is None:
            _jwks_client = jwt.PyJWKClient(f"{settings.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json", cache_keys=True)
        key = _jwks_client.get_signing_key_from_jwt(token)
        return jwt.decode(token, key.key, algorithms=["RS256", "ES256"], audience="authenticated")
    except jwt.ExpiredSignatureError:
        raise unauthorized("Your session has expired. Please sign in again.", "token_expired")
    except Exception:
        raise unauthorized("Invalid session. Please sign in again.", "invalid_token")


def safe_equal(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def hmac_sha256_hex(secret: str, message: str | bytes) -> str:
    msg = message.encode() if isinstance(message, str) else message
    return hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()


def random_digits(n: int = 6) -> str:
    return "".join(secrets.choice("0123456789") for _ in range(n))


def random_code(n: int = 6, alphabet: str = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789") -> str:
    return "".join(secrets.choice(alphabet) for _ in range(n))


class OtpStore:
    """In-memory OTP store (swap for Redis in multi-instance deployments)."""

    def __init__(self, ttl: int = 300, max_attempts: int = 5):
        self._data: dict[str, tuple[str, float, int]] = {}
        self._lock = threading.Lock()
        self.ttl = ttl
        self.max_attempts = max_attempts

    def issue(self, key: str, code: str) -> None:
        with self._lock:
            self._data[key] = (code, time.time() + self.ttl, 0)

    def verify(self, key: str, code: str) -> bool:
        with self._lock:
            row = self._data.get(key)
            if not row:
                return False
            saved, exp, attempts = row
            if time.time() > exp or attempts >= self.max_attempts:
                self._data.pop(key, None)
                return False
            if not safe_equal(saved, code):
                self._data[key] = (saved, exp, attempts + 1)
                return False
            self._data.pop(key, None)
            return True


otp_store = OtpStore()
