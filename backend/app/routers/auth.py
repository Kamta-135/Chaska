from __future__ import annotations

import zlib
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.deps import get_current_user, resolve_user
from app.core.errors import ApiError, bad_request, conflict, forbidden, unauthorized, unavailable
from app.core.sanitize import ShortText, clean_text, normalize_phone, slugify
from app.core.security import create_access_token, hash_password, otp_store, random_digits, verify_password
from app.db.base import get_db, utcnow
from app.models import DeliveryPartner, Profile, Restaurant, RestaurantStaff, User
from app.services import accounts, platform, supabase_auth
from app.services.notifications import notify

router = APIRouter(prefix="/auth", tags=["auth"])


class RestaurantApplication(BaseModel):
    name: ShortText = Field(min_length=2)
    address_line: ShortText = ""
    area: ShortText = ""
    cuisines: list[ShortText] = []
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)


class PartnerApplication(BaseModel):
    vehicle_type: Literal["bike", "scooter", "bicycle", "ev"] = "bike"
    vehicle_number: ShortText = ""


class SignupIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)
    full_name: ShortText = Field(min_length=2)
    phone: str | None = None
    role: Literal["customer", "restaurant", "delivery"] = "customer"
    referral_code: ShortText | None = None
    restaurant: RestaurantApplication | None = None
    partner: PartnerApplication | None = None

    @field_validator("password")
    @classmethod
    def _pw(cls, v: str) -> str:
        if v.lower() == v or not any(c.isdigit() for c in v):
            raise ValueError("Use at least one uppercase letter and one number.")
        return v


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=72)


class OtpRequestIn(BaseModel):
    phone: str


class OtpVerifyIn(BaseModel):
    phone: str
    code: str = Field(min_length=4, max_length=8)
    full_name: ShortText | None = None


class PasswordChangeIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=72)


def _session(db: Session, user: User, token: str | None = None) -> dict:
    user.last_login_at = utcnow()
    db.commit()
    return {"access_token": token or create_access_token(user.id, user.role_name), "token_type": "bearer", "user": accounts.user_dict(db, user)}


def _provision_role_records(db: Session, user: User, body: SignupIn) -> None:
    from app.services import catalog

    if body.role == "restaurant":
        info = body.restaurant or RestaurantApplication(name=f"{body.full_name}'s Kitchen")
        slug = slugify(info.name)
        n = 1
        while db.scalar(select(Restaurant.id).where(Restaurant.slug == slug)):
            n += 1
            slug = f"{slugify(info.name)}-{n}"
        r = Restaurant(
            owner_id=user.id, slug=slug, name=info.name, owner_name=body.full_name, phone=normalize_phone(body.phone), email=body.email, address_line=info.address_line, area=info.area,
            cuisines=list(info.cuisines), lat=info.lat if info.lat is not None else settings.default_lat, lng=info.lng if info.lng is not None else settings.default_lng, status="pending",
            emoji="🍽️", brand_hue=(zlib.crc32(slug.encode()) % 360), commission_pct=Decimal(str(platform.get_group(db, "commission")["default_pct"])),
        )
        db.add(r)
        db.flush()
        db.add(RestaurantStaff(restaurant_id=r.id, user_id=user.id, staff_role="owner"))
        for admin in db.scalars(select(User).join(User.role).where(User.role.has(name="admin"))):
            notify(db, admin.id, "admin_alert", "New restaurant application", f"{r.name} is waiting for approval.", {"restaurant_id": str(r.id)}, external=False)
    elif body.role == "delivery":
        info = body.partner or PartnerApplication()
        db.add(DeliveryPartner(user_id=user.id, vehicle_type=info.vehicle_type, vehicle_number=info.vehicle_number.upper(), status="pending", city=settings.default_city))
        for admin in db.scalars(select(User).join(User.role).where(User.role.has(name="admin"))):
            notify(db, admin.id, "admin_alert", "New delivery partner application", f"{body.full_name} applied to deliver.", external=False)


@router.post("/signup", status_code=201)
def signup(body: SignupIn, db: Session = Depends(get_db)):
    if settings.auth_provider == "supabase":
        supabase_auth.signup(body.email, body.password, body.full_name, body.role)
        tok = supabase_auth.login(body.email, body.password) if body.role != "customer" or settings.supabase_service_role_key else None
        if not tok:
            return {"message": "Check your email to confirm your account, then sign in.", "needs_confirmation": True}
        user = resolve_user(db, tok["access_token"])
        _provision_role_records(db, user, body)
        return _session(db, user, tok["access_token"])
    user = accounts.create_user(db, email=body.email, password=body.password, full_name=body.full_name, role=body.role, phone=body.phone, referral_code=body.referral_code)
    _provision_role_records(db, user, body)
    return _session(db, user)


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    if settings.auth_provider == "supabase":
        tok = supabase_auth.login(body.email, body.password)
        user = resolve_user(db, tok["access_token"])
        return _session(db, user, tok["access_token"])
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower()))
    if not user or not verify_password(body.password, user.password_hash):
        raise unauthorized("Incorrect email or password.", "invalid_credentials")
    if not user.is_active:
        raise forbidden("This account has been deactivated. Contact support.", "account_disabled")
    return _session(db, user)


@router.post("/refresh")
def refresh(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if settings.auth_provider == "supabase":
        raise bad_request("use_supabase_refresh", "Refresh the session with Supabase.")
    return _session(db, user)


@router.get("/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"user": accounts.user_dict(db, user)}


@router.post("/logout")
def logout(user: User = Depends(get_current_user)):
    return {"ok": True}  # stateless tokens: the client discards them (server-side revocation list is a drop-in extension)


@router.post("/password")
def change_password(body: PasswordChangeIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.auth_provider != "local":
        raise bad_request("managed_by_provider", "Your password is managed by your sign-in provider.")
    if not verify_password(body.current_password, user.password_hash):
        raise unauthorized("Current password is incorrect.", "invalid_credentials")
    user.password_hash = hash_password(body.new_password)
    db.commit()
    return {"ok": True}


@router.post("/otp/request")
def otp_request(body: OtpRequestIn):
    phone = normalize_phone(body.phone)
    if not phone:
        raise bad_request("invalid_phone", "Enter a valid 10-digit mobile number.")
    if settings.auth_provider == "supabase":
        supabase_auth.request_otp(phone)
        return {"sent": True, "demo": False}
    if settings.demo_mode:
        otp_store.issue(phone, settings.otp_demo_code)
        return {"sent": True, "demo": True, "hint": f"Demo mode: use code {settings.otp_demo_code}"}
    if not (settings.twilio_account_sid and settings.twilio_auth_token):
        raise unavailable("sms_not_configured", "SMS sign-in isn't configured yet. Please use email.")
    code = random_digits(6)
    otp_store.issue(phone, code)
    from app.services.notifications import TwilioChannel

    TwilioChannel().send(to={"phone": phone}, title="Chaska", body=f"Your Chaska code is {code}. It expires in 5 minutes.", data=None)
    return {"sent": True, "demo": False}


@router.post("/otp/verify")
def otp_verify(body: OtpVerifyIn, db: Session = Depends(get_db)):
    phone = normalize_phone(body.phone)
    if not phone:
        raise bad_request("invalid_phone", "Enter a valid 10-digit mobile number.")
    if settings.auth_provider == "supabase":
        tok = supabase_auth.verify_otp(phone, body.code)
        user = resolve_user(db, tok["access_token"])
        return _session(db, user, tok["access_token"])
    if not otp_store.verify(phone, body.code):
        raise unauthorized("That code is incorrect or has expired.", "invalid_otp")
    prof = db.scalar(select(Profile).where(Profile.phone == phone))
    if prof:
        user = db.get(User, prof.user_id)
    else:
        user = accounts.create_user(db, email=f"{phone}@phone.chaska.local", password=None, full_name=body.full_name or "Chaska Foodie", phone=phone, provider="otp")
    if not user.is_active:
        raise forbidden("This account has been deactivated.", "account_disabled")
    return _session(db, user)


@router.post("/google/demo")
def google_demo(db: Session = Depends(get_db)):
    """DEMO_MODE stand-in for the Google OAuth flow (the production flow redirects through Supabase)."""
    if not settings.demo_mode or settings.auth_provider == "supabase":
        raise forbidden("Demo Google sign-in is only available in demo mode.", "demo_only")
    email = "google.demo@chaska.demo"
    user = db.scalar(select(User).where(User.email == email))
    if not user:
        user = accounts.create_user(db, email=email, password=None, full_name="Google Demo User", provider="google-demo")
    return _session(db, user)


@router.get("/google/url")
def google_url(redirect_to: str | None = None):
    if settings.auth_provider != "supabase":
        raise unavailable("google_not_configured", "Google sign-in needs Supabase Auth (AUTH_PROVIDER=supabase).")
    return {"url": supabase_auth.google_url(redirect_to or f"{settings.public_app_url}/auth/callback")}
