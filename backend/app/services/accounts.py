"""Account creation and serialisation shared by auth routes, seeding and Supabase provisioning."""
from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import conflict
from app.core.sanitize import normalize_phone
from app.core.security import hash_password, random_code
from app.models import DeliveryPartner, Profile, Restaurant, RestaurantStaff, Role, User, UserPreference
from app.services import foodcoins, platform

ROLES = {
    "customer": "Orders food",
    "restaurant": "Restaurant owner / staff",
    "delivery": "Delivery partner",
    "admin": "Platform administrator",
}


def ensure_roles(db: Session) -> None:
    existing = {r.name for r in db.scalars(select(Role))}
    for name, desc in ROLES.items():
        if name not in existing:
            db.add(Role(name=name, description=desc))
    db.flush()


def get_role(db: Session, name: str) -> Role:
    r = db.scalar(select(Role).where(Role.name == name))
    if not r:
        ensure_roles(db)
        r = db.scalar(select(Role).where(Role.name == name))
    return r


def create_user(
    db: Session,
    *,
    email: str,
    password: str | None,
    full_name: str,
    role: str = "customer",
    phone: str | None = None,
    provider: str = "local",
    supabase_uid: str | None = None,
    referral_code: str | None = None,
    welcome_bonus: bool = True,
) -> User:
    email = email.strip().lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise conflict("email_taken", "An account with this email already exists.")
    phone_n = normalize_phone(phone)
    if phone_n and db.scalar(select(Profile).where(Profile.phone == phone_n)):
        raise conflict("phone_taken", "This phone number is already registered.")
    user = User(
        email=email,
        password_hash=hash_password(password) if password else None,
        auth_provider=provider,
        supabase_uid=supabase_uid,
        role_id=get_role(db, role).id,
        email_verified=provider != "local",
    )
    db.add(user)
    db.flush()
    referrer_id = None
    if referral_code:
        ref = db.scalar(select(Profile).where(Profile.referral_code == referral_code.strip().upper()))
        referrer_id = ref.user_id if ref else None
    first = (full_name.split() or ["Guest"])[0].upper()[:6]
    profile = Profile(
        user_id=user.id,
        full_name=full_name,
        phone=phone_n,
        referral_code=f"CHASKA-{first}{random_code(3)}",
        referred_by=referrer_id,
    )
    db.add(profile)
    db.add(UserPreference(user_id=user.id))
    db.flush()
    db.refresh(user)
    if role == "customer":
        foodcoins.get_wallet(db, user.id)
        bonus = int(platform.get_group(db, "foodcoins")["welcome_bonus"])
        if welcome_bonus and bonus:
            foodcoins.credit(db, user.id, bonus, "welcome", "Welcome to Chaska!")
    return user


def restaurant_for_user(db: Session, user: User) -> tuple[Restaurant, str] | None:
    row = db.execute(
        select(Restaurant, RestaurantStaff.staff_role)
        .join(RestaurantStaff, RestaurantStaff.restaurant_id == Restaurant.id)
        .where(RestaurantStaff.user_id == user.id, RestaurantStaff.is_active.is_(True))
        .limit(1)
    ).first()
    if row:
        return row[0], row[1]
    owned = db.scalar(select(Restaurant).where(Restaurant.owner_id == user.id).limit(1))
    return (owned, "owner") if owned else None


def partner_for_user(db: Session, user: User) -> DeliveryPartner | None:
    return db.scalar(select(DeliveryPartner).where(DeliveryPartner.user_id == user.id))


def user_dict(db: Session, user: User) -> dict:
    p = user.profile
    d = {
        "id": str(user.id),
        "email": user.email,
        "role": user.role_name,
        "full_name": p.full_name if p else "",
        "phone": p.phone if p else None,
        "avatar_url": p.avatar_url if p else None,
        "referral_code": p.referral_code if p else None,
        "wallet_balance": float(p.wallet_balance) if p else 0.0,
        "is_active": user.is_active,
        "created_at": user.created_at.isoformat(),
    }
    if user.role_name == "customer":
        w = foodcoins.get_wallet(db, user.id)
        d["foodcoins"] = w.balance
    elif user.role_name == "restaurant":
        rs = restaurant_for_user(db, user)
        if rs:
            d["restaurant_id"] = str(rs[0].id)
            d["restaurant_name"] = rs[0].name
            d["restaurant_status"] = rs[0].status
            d["staff_role"] = rs[1]
    elif user.role_name == "delivery":
        dp = partner_for_user(db, user)
        if dp:
            d["partner_id"] = str(dp.id)
            d["partner_status"] = dp.status
    return d
