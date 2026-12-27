"""Authentication + RBAC dependencies."""
from __future__ import annotations

import uuid
from typing import Callable

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import forbidden, unauthorized
from app.core.security import decode_local_token, decode_supabase_token
from app.db.base import get_db, utcnow
from app.models import DeliveryPartner, Restaurant, User

bearer = HTTPBearer(auto_error=False)


def resolve_user(db: Session, token: str) -> User:
    """Turn a bearer token into a local `User`, provisioning one on first Supabase login."""
    if settings.auth_provider == "supabase":
        claims = decode_supabase_token(token)
        uid = claims.get("sub")
        user = db.scalar(select(User).where(User.supabase_uid == uid))
        if not user:
            from app.services import accounts

            email = (claims.get("email") or f"{uid}@supabase.local").lower()
            existing = db.scalar(select(User).where(User.email == email))
            if existing:
                existing.supabase_uid = uid
                existing.auth_provider = "supabase"
                user = existing
            else:
                meta = claims.get("user_metadata") or {}
                app_meta = claims.get("app_metadata") or {}
                role = app_meta.get("chaska_role", "customer")  # app_metadata is only writable with the service-role key
                if role not in accounts.ROLES:
                    role = "customer"
                user = accounts.create_user(
                    db,
                    email=email,
                    password=None,
                    full_name=meta.get("full_name") or meta.get("name") or email.split("@")[0],
                    role=role,
                    provider="supabase",
                    supabase_uid=uid,
                )
            db.commit()
    else:
        claims = decode_local_token(token)
        try:
            uid = uuid.UUID(claims["sub"])
        except (KeyError, ValueError):
            raise unauthorized("Invalid session. Please sign in again.", "invalid_token")
        user = db.get(User, uid)
    if not user:
        raise unauthorized("Account not found. Please sign in again.", "invalid_token")
    if not user.is_active:
        raise forbidden("This account has been deactivated. Contact support.", "account_disabled")
    return user


def get_optional_user(creds: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> User | None:
    if not creds:
        return None
    return resolve_user(db, creds.credentials)


def get_current_user(creds: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> User:
    if not creds:
        raise unauthorized()
    return resolve_user(db, creds.credentials)


def require_roles(*roles: str) -> Callable[..., User]:
    def dep(user: User = Depends(get_current_user)) -> User:
        if user.role_name not in roles:
            raise forbidden(f"This area is only available to {' / '.join(roles)} accounts.", "wrong_role")
        return user

    return dep


require_customer = require_roles("customer")
require_admin = require_roles("admin")


class RestaurantContext:
    def __init__(self, user: User, restaurant: Restaurant, staff_role: str):
        self.user, self.restaurant, self.staff_role = user, restaurant, staff_role

    @property
    def can_manage(self) -> bool:
        return self.staff_role in ("owner", "manager")


def get_restaurant_ctx(user: User = Depends(require_roles("restaurant")), db: Session = Depends(get_db)) -> RestaurantContext:
    from app.services import accounts

    found = accounts.restaurant_for_user(db, user)
    if not found:
        raise forbidden("No restaurant is linked to this account.", "no_restaurant")
    return RestaurantContext(user, found[0], found[1])


def get_manager_ctx(ctx: RestaurantContext = Depends(get_restaurant_ctx)) -> RestaurantContext:
    if not ctx.can_manage:
        raise forbidden("Only owners and managers can do that.", "staff_forbidden")
    return ctx


def get_approved_ctx(ctx: RestaurantContext = Depends(get_restaurant_ctx)) -> RestaurantContext:
    if ctx.restaurant.status != "approved":
        raise forbidden("Your restaurant is not approved yet. You can finish onboarding while you wait.", "restaurant_not_approved")
    return ctx


def get_partner(user: User = Depends(require_roles("delivery")), db: Session = Depends(get_db)) -> DeliveryPartner:
    dp = db.scalar(select(DeliveryPartner).where(DeliveryPartner.user_id == user.id))
    if not dp:
        raise forbidden("No delivery profile is linked to this account.", "no_partner")
    return dp


def get_approved_partner(dp: DeliveryPartner = Depends(get_partner)) -> DeliveryPartner:
    if dp.status != "approved":
        raise forbidden("Your delivery account is not approved yet.", "partner_not_approved")
    return dp


def touch_login(db: Session, user: User) -> None:
    user.last_login_at = utcnow()
