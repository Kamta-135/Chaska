"""Thin Supabase Auth (GoTrue) client used when AUTH_PROVIDER=supabase.

Passwords are handled by Supabase – Chaska never stores them in that mode. Roles are read from the token's
`app_metadata.chaska_role`, which only the service-role key can write.
"""
from __future__ import annotations

import httpx

from app.core.config import settings
from app.core.errors import ApiError, bad_request, unauthorized, unavailable


def _base() -> str:
    if not settings.supabase_url:
        raise unavailable("supabase_not_configured", "Supabase Auth isn't configured on the server.")
    return settings.supabase_url.rstrip("/") + "/auth/v1"


def _anon() -> dict:
    return {"apikey": settings.supabase_anon_key, "Content-Type": "application/json"}


def _service() -> dict:
    return {"apikey": settings.supabase_service_role_key, "Authorization": f"Bearer {settings.supabase_service_role_key}", "Content-Type": "application/json"}


def _raise(r: httpx.Response, default: str) -> None:
    try:
        msg = r.json().get("msg") or r.json().get("error_description") or r.json().get("message") or default
    except Exception:
        msg = default
    if r.status_code in (400, 401, 422):
        raise ApiError(401 if "credentials" in msg.lower() else 400, "auth_failed", msg)
    raise unavailable("auth_provider_error", "Sign-in service is unavailable. Please try again.")


def signup(email: str, password: str, full_name: str, role: str = "customer") -> dict:
    meta = {"full_name": full_name}
    if settings.supabase_service_role_key:  # admin API: sets app_metadata role & skips email confirmation for staff-created roles
        r = httpx.post(f"{_base()}/admin/users", headers=_service(), json={"email": email, "password": password, "email_confirm": role != "customer", "user_metadata": meta, "app_metadata": {"chaska_role": role}}, timeout=12)
    else:
        if role != "customer":
            raise bad_request("role_not_allowed", "Restaurant and delivery sign-ups need the service-role key to be configured.")
        r = httpx.post(f"{_base()}/signup", headers=_anon(), json={"email": email, "password": password, "data": meta}, timeout=12)
    if r.status_code >= 400:
        _raise(r, "Couldn't create the account.")
    return r.json()


def login(email: str, password: str) -> dict:
    r = httpx.post(f"{_base()}/token?grant_type=password", headers=_anon(), json={"email": email, "password": password}, timeout=12)
    if r.status_code >= 400:
        _raise(r, "Invalid email or password.")
    return r.json()


def request_otp(phone: str) -> None:
    r = httpx.post(f"{_base()}/otp", headers=_anon(), json={"phone": f"+91{phone}"}, timeout=12)
    if r.status_code >= 400:
        _raise(r, "Couldn't send the OTP.")


def verify_otp(phone: str, code: str) -> dict:
    r = httpx.post(f"{_base()}/verify", headers=_anon(), json={"type": "sms", "phone": f"+91{phone}", "token": code}, timeout=12)
    if r.status_code >= 400:
        raise unauthorized("That code is incorrect or has expired.", "invalid_otp")
    return r.json()


def google_url(redirect_to: str) -> str:
    from urllib.parse import quote

    return f"{_base()}/authorize?provider=google&redirect_to={quote(redirect_to, safe='')}"
