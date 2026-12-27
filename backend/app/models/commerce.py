from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, JSONType, Money, UTCDateTime, created, fk, pk, utcnow


class Favorite(Base):
    __tablename__ = "favorites"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    kind: Mapped[str] = mapped_column(String(12), nullable=False)  # restaurant | dish | cuisine
    ref: Mapped[str] = mapped_column(String(80), nullable=False)  # uuid string or cuisine name
    created_at: Mapped[datetime] = created()
    __table_args__ = (UniqueConstraint("user_id", "kind", "ref", name="uq_favorite"),)


class Cart(Base):
    __tablename__ = "carts"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id", unique=True)
    restaurant_id: Mapped[uuid.UUID | None] = fk("restaurants.id", nullable=True, ondelete="SET NULL")
    coupon_code: Mapped[str | None] = mapped_column(String(40))
    tip: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    instructions: Mapped[str | None] = mapped_column(String(300))
    foodcoins_to_redeem: Mapped[int] = mapped_column(Integer, default=0)
    group_order_id: Mapped[uuid.UUID | None] = fk("group_orders.id", nullable=True, ondelete="SET NULL")
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    items: Mapped[list["CartItem"]] = relationship(back_populates="cart", cascade="all, delete-orphan", order_by="CartItem.created_at")
    restaurant: Mapped["Restaurant"] = relationship("Restaurant", lazy="joined")


class CartItem(Base):
    __tablename__ = "cart_items"
    id: Mapped[uuid.UUID] = pk()
    cart_id: Mapped[uuid.UUID] = fk("carts.id")
    food_item_id: Mapped[uuid.UUID] = fk("food_items.id")
    variant_id: Mapped[uuid.UUID | None] = fk("food_item_variants.id", nullable=True, ondelete="SET NULL")
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    spice_level: Mapped[int | None] = mapped_column(Integer)
    addon_ids: Mapped[list] = mapped_column(JSONType, default=list)
    instructions: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = created()

    cart: Mapped[Cart] = relationship(back_populates="items")
    food_item: Mapped["FoodItem"] = relationship("FoodItem", lazy="joined")


class Coupon(Base):
    __tablename__ = "coupons"
    id: Mapped[uuid.UUID] = pk()
    code: Mapped[str] = mapped_column(String(40), unique=True, index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(120), default="")
    description: Mapped[str] = mapped_column(String(300), default="")
    kind: Mapped[str] = mapped_column(String(16), nullable=False)  # flat | percent | free_delivery
    value: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    min_order: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    max_discount: Mapped[Decimal | None] = mapped_column(Money)
    first_order_only: Mapped[bool] = mapped_column(Boolean, default=False)
    restaurant_id: Mapped[uuid.UUID | None] = fk("restaurants.id", nullable=True)  # restaurant-specific
    assigned_user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True)  # personal (reward) coupons
    starts_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    usage_limit: Mapped[int | None] = mapped_column(Integer)  # total redemptions
    per_user_limit: Mapped[int] = mapped_column(Integer, default=1)
    used_count: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_public: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = created()


class CouponUsage(Base):
    __tablename__ = "coupon_usage"
    id: Mapped[uuid.UUID] = pk()
    coupon_id: Mapped[uuid.UUID] = fk("coupons.id")
    user_id: Mapped[uuid.UUID] = fk("users.id")
    order_id: Mapped[uuid.UUID] = fk("orders.id")
    discount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    created_at: Mapped[datetime] = created()
    __table_args__ = (Index("ix_coupon_usage_coupon_user", "coupon_id", "user_id"),)


class Offer(Base):
    """Automatically applied promotions created by admins (global) or restaurants."""

    __tablename__ = "offers"
    id: Mapped[uuid.UUID] = pk()
    restaurant_id: Mapped[uuid.UUID | None] = fk("restaurants.id", nullable=True)  # None = platform-wide
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(String(300), default="")
    kind: Mapped[str] = mapped_column(String(16), nullable=False)  # flat | percent | combo | bogo | free_delivery | time_based
    value: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))  # ₹ for flat/combo price, % for percent/time_based
    min_order: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    max_discount: Mapped[Decimal | None] = mapped_column(Money)
    buy_qty: Mapped[int] = mapped_column(Integer, default=1)  # bogo
    get_qty: Mapped[int] = mapped_column(Integer, default=1)
    item_ids: Mapped[list] = mapped_column(JSONType, default=list)  # eligible dishes (bogo/combo); empty = any
    time_from: Mapped[str | None] = mapped_column(String(5))  # "15:00" for time-based offers
    time_to: Mapped[str | None] = mapped_column(String(5))
    starts_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    funded_by: Mapped[str] = mapped_column(String(12), default="restaurant")  # restaurant | platform
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = created()


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[uuid.UUID] = pk()
    order_number: Mapped[str] = mapped_column(String(16), unique=True, index=True, nullable=False)
    customer_id: Mapped[uuid.UUID] = fk("users.id", ondelete="RESTRICT")
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id", ondelete="RESTRICT")
    partner_id: Mapped[uuid.UUID | None] = fk("delivery_partners.id", nullable=True, ondelete="SET NULL")
    group_order_id: Mapped[uuid.UUID | None] = fk("group_orders.id", nullable=True, ondelete="SET NULL")
    status: Mapped[str] = mapped_column(String(20), default="pending_payment", index=True)
    # delivery snapshot
    address: Mapped[dict] = mapped_column(JSONType, default=dict)
    delivery_lat: Mapped[float] = mapped_column(Float, nullable=False)
    delivery_lng: Mapped[float] = mapped_column(Float, nullable=False)
    contact_name: Mapped[str] = mapped_column(String(120), default="")
    contact_phone: Mapped[str] = mapped_column(String(20), default="")
    delivery_instructions: Mapped[str | None] = mapped_column(String(300))
    kitchen_instructions: Mapped[str | None] = mapped_column(String(300))
    distance_km: Mapped[float] = mapped_column(Float, default=0)
    # money
    subtotal: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    offer_discount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    coupon_discount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    foodcoins_discount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    foodcoins_used: Mapped[int] = mapped_column(Integer, default=0)
    delivery_fee: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    packaging_fee: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    platform_fee: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    taxes: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    tip: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    total: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    coupon_code: Mapped[str | None] = mapped_column(String(40))
    offer_title: Mapped[str | None] = mapped_column(String(120))
    commission_amount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    restaurant_payout: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    foodcoins_earned: Mapped[int] = mapped_column(Integer, default=0)
    # payment
    payment_method: Mapped[str] = mapped_column(String(16), default="cod")  # upi | card | netbanking | wallet | cod
    payment_status: Mapped[str] = mapped_column(String(24), default="pending")  # pending | paid | failed | refunded | partially_refunded | cod_pending
    # timing
    prep_time_min: Mapped[int] = mapped_column(Integer, default=20)
    eta_at: Mapped[datetime | None] = mapped_column(UTCDateTime)  # promised delivery time
    eta_reason: Mapped[str | None] = mapped_column(String(200))
    eta_log: Mapped[list] = mapped_column(JSONType, default=list)
    delivery_otp: Mapped[str | None] = mapped_column(String(6))
    otp_attempts: Mapped[int] = mapped_column(Integer, default=0)
    placed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    accepted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    preparing_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    ready_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    picked_up_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    delivered_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    cancelled_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    cancelled_by: Mapped[str | None] = mapped_column(String(16))
    cancel_reason: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = created()

    items: Mapped[list["OrderItem"]] = relationship(back_populates="order", cascade="all, delete-orphan")
    history: Mapped[list["OrderStatusHistory"]] = relationship(back_populates="order", cascade="all, delete-orphan", order_by="OrderStatusHistory.created_at")
    restaurant: Mapped["Restaurant"] = relationship("Restaurant", lazy="joined")
    customer: Mapped["User"] = relationship("User", lazy="joined", foreign_keys=[customer_id])

    __table_args__ = (
        Index("ix_orders_customer_created", "customer_id", "created_at"),
        Index("ix_orders_restaurant_status", "restaurant_id", "status"),
        Index("ix_orders_created", "created_at"),
    )


class OrderItem(Base):
    __tablename__ = "order_items"
    id: Mapped[uuid.UUID] = pk()
    order_id: Mapped[uuid.UUID] = fk("orders.id")
    food_item_id: Mapped[uuid.UUID | None] = fk("food_items.id", nullable=True, ondelete="SET NULL")
    ordered_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")  # group orders
    name: Mapped[str] = mapped_column(String(140), nullable=False)
    cuisine: Mapped[str] = mapped_column(String(60), default="")
    is_veg: Mapped[bool] = mapped_column(Boolean, default=True)
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    unit_price: Mapped[Decimal] = mapped_column(Money, nullable=False)  # incl. variant + add-ons
    line_total: Mapped[Decimal] = mapped_column(Money, nullable=False)
    variant_name: Mapped[str | None] = mapped_column(String(60))
    spice_level: Mapped[int | None] = mapped_column(Integer)
    addons: Mapped[list] = mapped_column(JSONType, default=list)  # [{id,name,price}]
    tags: Mapped[list] = mapped_column(JSONType, default=list)
    instructions: Mapped[str | None] = mapped_column(String(300))

    order: Mapped[Order] = relationship(back_populates="items")


class OrderStatusHistory(Base):
    __tablename__ = "order_status_history"
    id: Mapped[uuid.UUID] = pk()
    order_id: Mapped[uuid.UUID] = fk("orders.id")
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    note: Mapped[str | None] = mapped_column(String(300))
    actor_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    actor_role: Mapped[str | None] = mapped_column(String(16))
    created_at: Mapped[datetime] = created()

    order: Mapped[Order] = relationship(back_populates="history")


class Payment(Base):
    __tablename__ = "payments"
    id: Mapped[uuid.UUID] = pk()
    order_id: Mapped[uuid.UUID | None] = fk("orders.id", nullable=True)  # NULL for wallet top-ups
    user_id: Mapped[uuid.UUID] = fk("users.id", ondelete="RESTRICT")
    group_member_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)  # split payments (FK-less to avoid a cycle)
    provider: Mapped[str] = mapped_column(String(16), default="mock")  # razorpay | mock | cod | wallet
    method: Mapped[str] = mapped_column(String(16), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Money, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    status: Mapped[str] = mapped_column(String(24), default="created")  # created | pending | captured | failed | refunded | partially_refunded
    provider_order_id: Mapped[str | None] = mapped_column(String(64), index=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(64), index=True)
    failure_reason: Mapped[str | None] = mapped_column(String(300))
    meta: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = created()
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    __table_args__ = (Index("ix_payments_order", "order_id"),)


class Refund(Base):
    __tablename__ = "refunds"
    id: Mapped[uuid.UUID] = pk()
    order_id: Mapped[uuid.UUID] = fk("orders.id")
    payment_id: Mapped[uuid.UUID | None] = fk("payments.id", nullable=True, ondelete="SET NULL")
    user_id: Mapped[uuid.UUID] = fk("users.id", ondelete="RESTRICT")
    amount: Mapped[Decimal] = mapped_column(Money, nullable=False)
    reason: Mapped[str] = mapped_column(String(300), default="")
    status: Mapped[str] = mapped_column(String(16), default="requested")  # requested | approved | processing | completed | rejected
    provider_refund_id: Mapped[str | None] = mapped_column(String(64))
    destination: Mapped[str] = mapped_column(String(16), default="source")  # source | wallet | foodcoins
    admin_note: Mapped[str | None] = mapped_column(String(300))
    processed_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = created()
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    order: Mapped[Order] = relationship("Order", lazy="joined")


class Review(Base):
    __tablename__ = "reviews"
    id: Mapped[uuid.UUID] = pk()
    order_id: Mapped[uuid.UUID] = fk("orders.id", unique=True)
    customer_id: Mapped[uuid.UUID] = fk("users.id")
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id")
    partner_id: Mapped[uuid.UUID | None] = fk("delivery_partners.id", nullable=True, ondelete="SET NULL")
    rating_food: Mapped[int] = mapped_column(Integer, nullable=False)
    rating_packaging: Mapped[int] = mapped_column(Integer, nullable=False)
    rating_restaurant: Mapped[int] = mapped_column(Integer, nullable=False)
    rating_delivery: Mapped[int | None] = mapped_column(Integer)
    rating_overall: Mapped[int] = mapped_column(Integer, nullable=False)
    comment: Mapped[str | None] = mapped_column(String(1500))
    restaurant_response: Mapped[str | None] = mapped_column(String(800))
    responded_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    status: Mapped[str] = mapped_column(String(12), default="published", index=True)  # published | flagged | hidden
    moderation_note: Mapped[str | None] = mapped_column(String(300))
    moderated_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = created()

    images: Mapped[list["ReviewImage"]] = relationship(cascade="all, delete-orphan")
    customer: Mapped["User"] = relationship("User", lazy="joined", foreign_keys=[customer_id])

    __table_args__ = (Index("ix_reviews_restaurant_created", "restaurant_id", "created_at"),)


class ReviewImage(Base):
    __tablename__ = "review_images"
    id: Mapped[uuid.UUID] = pk()
    review_id: Mapped[uuid.UUID] = fk("reviews.id")
    url: Mapped[str] = mapped_column(String(500), nullable=False)
    created_at: Mapped[datetime] = created()
