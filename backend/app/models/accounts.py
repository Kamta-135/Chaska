from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, JSONType, Money, UTCDateTime, created, fk, pk, utcnow


class Role(Base):
    __tablename__ = "roles"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)  # customer | restaurant | delivery | admin
    description: Mapped[str] = mapped_column(String(200), default="")


class User(Base):
    """Auth identity. With Supabase Auth, `supabase_uid` links to auth.users.id."""

    __tablename__ = "users"
    id: Mapped[uuid.UUID] = pk()
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True, nullable=False)
    password_hash: Mapped[str | None] = mapped_column(String(255))
    auth_provider: Mapped[str] = mapped_column(String(20), default="local")
    supabase_uid: Mapped[str | None] = mapped_column(String(64), unique=True)
    role_id: Mapped[int] = mapped_column(ForeignKey("roles.id"), nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = created()

    role: Mapped[Role] = relationship(lazy="joined")
    profile: Mapped["Profile"] = relationship(back_populates="user", uselist=False, lazy="joined", cascade="all, delete-orphan", foreign_keys="Profile.user_id")
    preferences: Mapped["UserPreference"] = relationship(back_populates="user", uselist=False, cascade="all, delete-orphan")

    @property
    def role_name(self) -> str:
        return self.role.name


class Profile(Base):
    __tablename__ = "profiles"
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    full_name: Mapped[str] = mapped_column(String(120), default="")
    phone: Mapped[str | None] = mapped_column(String(20), unique=True)
    avatar_url: Mapped[str | None] = mapped_column(String(500))
    referral_code: Mapped[str | None] = mapped_column(String(24), unique=True)
    referred_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    wallet_balance: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    created_at: Mapped[datetime] = created()
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="profile", foreign_keys=[user_id])


class UserPreference(Base):
    __tablename__ = "user_preferences"
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    diet: Mapped[str] = mapped_column(String(20), default="any")  # any | veg | non_veg | vegan | egg
    jain: Mapped[bool] = mapped_column(Boolean, default=False)
    spice_level: Mapped[int] = mapped_column(Integer, default=3)  # 1..5
    favorite_cuisines: Mapped[list] = mapped_column(JSONType, default=list)
    default_budget: Mapped[int | None] = mapped_column(Integer)
    allergies: Mapped[list] = mapped_column(JSONType, default=list)  # free-text, user-provided only
    personalization: Mapped[bool] = mapped_column(Boolean, default=True)
    notify: Mapped[dict] = mapped_column(
        JSONType,
        default=lambda: {
            "order_updates": True,
            "promotions": True,
            "ai_recommendations": True,
            "channels": {"in_app": True, "push": True, "email": True, "sms": False, "whatsapp": False},
        },
    )
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="preferences")


class Address(Base):
    __tablename__ = "addresses"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    label: Mapped[str] = mapped_column(String(20), default="home")  # home | work | other
    contact_name: Mapped[str] = mapped_column(String(120), default="")
    contact_phone: Mapped[str | None] = mapped_column(String(20))
    line1: Mapped[str] = mapped_column(String(200), nullable=False)
    line2: Mapped[str | None] = mapped_column(String(200))
    landmark: Mapped[str | None] = mapped_column(String(200))
    area: Mapped[str | None] = mapped_column(String(100))
    city: Mapped[str] = mapped_column(String(100), default="Indore")
    state: Mapped[str] = mapped_column(String(100), default="Madhya Pradesh")
    pincode: Mapped[str | None] = mapped_column(String(10))
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = created()


class PaymentMethod(Base):
    """Saved payment instruments – only tokens/masked details are stored, never raw card data."""

    __tablename__ = "payment_methods"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # upi | card | netbanking | wallet
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    details: Mapped[dict] = mapped_column(JSONType, default=dict)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = created()


class WalletTransaction(Base):
    __tablename__ = "wallet_transactions"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    amount: Mapped[Decimal] = mapped_column(Money, nullable=False)  # signed
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # topup | payment | refund
    ref_id: Mapped[str | None] = mapped_column(String(64))
    balance_after: Mapped[Decimal] = mapped_column(Money, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = created()


class SearchHistory(Base):
    __tablename__ = "search_history"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    query: Mapped[str] = mapped_column(String(300), nullable=False)
    parsed: Mapped[dict | None] = mapped_column(JSONType)
    result_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = created()
    __table_args__ = (Index("ix_search_history_user_created", "user_id", "created_at"),)


class Recommendation(Base):
    """Cached personalised recommendations (regenerated on demand)."""

    __tablename__ = "recommendations"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    food_item_id: Mapped[uuid.UUID] = fk("food_items.id")
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id")
    score: Mapped[float] = mapped_column(Float, default=0)
    reason: Mapped[str] = mapped_column(String(200), default="")
    context: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = created()
    __table_args__ = (Index("ix_reco_user_score", "user_id", "score"),)
