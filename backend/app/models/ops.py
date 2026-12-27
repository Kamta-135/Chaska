"""Delivery, engagement (FoodCoins, challenges), group orders, support and platform tables."""
from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, JSONType, Money, UTCDateTime, created, fk, pk, utcnow


# ----------------------------------------------------------------------------- delivery
class DeliveryPartner(Base):
    __tablename__ = "delivery_partners"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id", unique=True)
    city: Mapped[str] = mapped_column(String(100), default="Indore")
    vehicle_type: Mapped[str] = mapped_column(String(20), default="bike")  # bike | scooter | bicycle | ev
    vehicle_number: Mapped[str] = mapped_column(String(20), default="")
    licence_no: Mapped[str | None] = mapped_column(String(30))
    licence_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    id_type: Mapped[str | None] = mapped_column(String(20))  # aadhaar | voter | passport (number kept masked)
    id_number_masked: Mapped[str | None] = mapped_column(String(20))
    id_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    bank_account_no: Mapped[str | None] = mapped_column(String(32))
    bank_ifsc: Mapped[str | None] = mapped_column(String(16))
    upi_id: Mapped[str | None] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)  # pending | approved | rejected | suspended
    status_note: Mapped[str | None] = mapped_column(String(300))
    is_online: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    current_lat: Mapped[float | None] = mapped_column(Float)
    current_lng: Mapped[float | None] = mapped_column(Float)
    last_location_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    rating_avg: Mapped[float] = mapped_column(Float, default=0)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)
    total_deliveries: Mapped[int] = mapped_column(Integer, default=0)
    total_distance_km: Mapped[float] = mapped_column(Float, default=0)
    wallet_balance: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    created_at: Mapped[datetime] = created()

    user: Mapped["User"] = relationship("User", lazy="joined")


class DeliveryAssignment(Base):
    __tablename__ = "delivery_assignments"
    id: Mapped[uuid.UUID] = pk()
    order_id: Mapped[uuid.UUID] = fk("orders.id")
    partner_id: Mapped[uuid.UUID] = fk("delivery_partners.id")
    # offered | accepted | at_restaurant | picked_up | at_customer | delivered | rejected | expired | cancelled
    status: Mapped[str] = mapped_column(String(20), default="offered", index=True)
    pickup_distance_km: Mapped[float] = mapped_column(Float, default=0)
    drop_distance_km: Mapped[float] = mapped_column(Float, default=0)
    earning: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))  # base + distance (tips are separate)
    tip: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    bonus: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    incentive: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    offered_at: Mapped[datetime] = created()
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    accepted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    arrived_restaurant_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    picked_up_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    arrived_customer_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    delivered_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    reject_reason: Mapped[str | None] = mapped_column(String(200))

    order: Mapped["Order"] = relationship("Order", lazy="joined")
    partner: Mapped[DeliveryPartner] = relationship(lazy="joined")

    __table_args__ = (Index("ix_assign_partner_status", "partner_id", "status"), Index("ix_assign_order", "order_id"))


class DeliveryLocation(Base):
    __tablename__ = "delivery_locations"
    id: Mapped[uuid.UUID] = pk()
    partner_id: Mapped[uuid.UUID] = fk("delivery_partners.id")
    order_id: Mapped[uuid.UUID | None] = fk("orders.id", nullable=True, ondelete="SET NULL")
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    recorded_at: Mapped[datetime] = created()
    __table_args__ = (Index("ix_delloc_partner_time", "partner_id", "recorded_at"),)


class PayoutRequest(Base):
    __tablename__ = "payout_requests"
    id: Mapped[uuid.UUID] = pk()
    partner_id: Mapped[uuid.UUID] = fk("delivery_partners.id")
    amount: Mapped[Decimal] = mapped_column(Money, nullable=False)
    destination: Mapped[str] = mapped_column(String(80), default="")
    status: Mapped[str] = mapped_column(String(16), default="requested")  # requested | processing | paid | rejected
    note: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = created()
    processed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


# ----------------------------------------------------------------------------- engagement
class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    type: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(140), nullable=False)
    body: Mapped[str] = mapped_column(String(400), default="")
    data: Mapped[dict | None] = mapped_column(JSONType)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = created()
    __table_args__ = (Index("ix_notif_user_read_created", "user_id", "is_read", "created_at"),)


class FoodcoinsWallet(Base):
    __tablename__ = "foodcoins_wallets"
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    balance: Mapped[int] = mapped_column(Integer, default=0)
    lifetime_earned: Mapped[int] = mapped_column(Integer, default=0)
    lifetime_redeemed: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class FoodcoinsTransaction(Base):
    __tablename__ = "foodcoins_transactions"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    amount: Mapped[int] = mapped_column(Integer, nullable=False)  # signed
    kind: Mapped[str] = mapped_column(String(12), nullable=False)  # earn | redeem | refund | adjust | expire
    reason: Mapped[str] = mapped_column(String(24), nullable=False)  # order | review | referral | challenge | group_order | welcome | reward | admin
    description: Mapped[str] = mapped_column(String(200), default="")
    ref_id: Mapped[str | None] = mapped_column(String(64))
    balance_after: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = created()
    __table_args__ = (Index("ix_fc_tx_user_created", "user_id", "created_at"),)


class Challenge(Base):
    __tablename__ = "challenges"
    id: Mapped[uuid.UUID] = pk()
    slug: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(String(300), default="")
    kind: Mapped[str] = mapped_column(String(24), nullable=False)  # new_cuisines | healthy_orders | local_restaurants | orders | group_orders | reviews
    target: Mapped[int] = mapped_column(Integer, nullable=False)
    reward_coins: Mapped[int] = mapped_column(Integer, default=0)
    reward_badge: Mapped[str | None] = mapped_column(String(60))
    reward_coupon: Mapped[dict | None] = mapped_column(JSONType)  # {"kind":"flat","value":50,"min_order":249}
    icon: Mapped[str] = mapped_column(String(8), default="🏅")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class UserChallenge(Base):
    __tablename__ = "user_challenges"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    challenge_id: Mapped[uuid.UUID] = fk("challenges.id")
    progress: Mapped[int] = mapped_column(Integer, default=0)
    seen: Mapped[list] = mapped_column(JSONType, default=list)  # distinct values counted so far (cuisines, restaurants)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    claimed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    challenge: Mapped[Challenge] = relationship(lazy="joined")
    __table_args__ = (UniqueConstraint("user_id", "challenge_id", name="uq_user_challenge"),)


class UserBadge(Base):
    __tablename__ = "user_badges"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    icon: Mapped[str] = mapped_column(String(8), default="🏅")
    earned_at: Mapped[datetime] = created()
    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_user_badge"),)


# ----------------------------------------------------------------------------- group orders
class GroupOrder(Base):
    __tablename__ = "group_orders"
    id: Mapped[uuid.UUID] = pk()
    code: Mapped[str] = mapped_column(String(12), unique=True, index=True, nullable=False)
    organizer_id: Mapped[uuid.UUID] = fk("users.id")
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id")
    title: Mapped[str] = mapped_column(String(120), default="")
    per_person_budget: Mapped[Decimal | None] = mapped_column(Money)
    deadline_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    # waiting | ordering | locked | placed | accepted | preparing | out_for_delivery | delivered | cancelled
    status: Mapped[str] = mapped_column(String(20), default="waiting", index=True)
    payment_mode: Mapped[str] = mapped_column(String(12), default="organizer")  # organizer | individual
    order_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("orders.id", ondelete="SET NULL", use_alter=True, name="fk_group_orders_order_id"), nullable=True, index=True)  # use_alter breaks the orders <-> group_orders creation cycle
    address: Mapped[dict | None] = mapped_column(JSONType)
    checkout: Mapped[dict | None] = mapped_column(JSONType)  # captured contact/instructions/tip for deferred payment
    created_at: Mapped[datetime] = created()

    members: Mapped[list["GroupOrderMember"]] = relationship(back_populates="group", cascade="all, delete-orphan", order_by="GroupOrderMember.joined_at")
    items: Mapped[list["GroupOrderItem"]] = relationship(back_populates="group", cascade="all, delete-orphan")
    restaurant: Mapped["Restaurant"] = relationship("Restaurant", lazy="joined")


class GroupOrderMember(Base):
    __tablename__ = "group_order_members"
    id: Mapped[uuid.UUID] = pk()
    group_order_id: Mapped[uuid.UUID] = fk("group_orders.id")
    user_id: Mapped[uuid.UUID] = fk("users.id")
    display_name: Mapped[str] = mapped_column(String(80), default="")
    paid: Mapped[bool] = mapped_column(Boolean, default=False)
    paid_amount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    joined_at: Mapped[datetime] = created()

    group: Mapped[GroupOrder] = relationship(back_populates="members")
    __table_args__ = (UniqueConstraint("group_order_id", "user_id", name="uq_group_member"),)


class GroupOrderItem(Base):
    __tablename__ = "group_order_items"
    id: Mapped[uuid.UUID] = pk()
    group_order_id: Mapped[uuid.UUID] = fk("group_orders.id")
    member_id: Mapped[uuid.UUID] = fk("group_order_members.id")
    food_item_id: Mapped[uuid.UUID] = fk("food_items.id")
    variant_id: Mapped[uuid.UUID | None] = fk("food_item_variants.id", nullable=True, ondelete="SET NULL")
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    spice_level: Mapped[int | None] = mapped_column(Integer)
    addon_ids: Mapped[list] = mapped_column(JSONType, default=list)
    instructions: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = created()

    group: Mapped[GroupOrder] = relationship(back_populates="items")
    food_item: Mapped["FoodItem"] = relationship("FoodItem", lazy="joined")


# ----------------------------------------------------------------------------- support & admin
class SupportTicket(Base):
    __tablename__ = "support_tickets"
    id: Mapped[uuid.UUID] = pk()
    ticket_no: Mapped[str] = mapped_column(String(16), unique=True, nullable=False)
    user_id: Mapped[uuid.UUID] = fk("users.id")
    order_id: Mapped[uuid.UUID | None] = fk("orders.id", nullable=True, ondelete="SET NULL")
    category: Mapped[str] = mapped_column(String(24), nullable=False)
    subject: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(String(2000), default="")
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)  # open | in_progress | resolved | closed
    priority: Mapped[str] = mapped_column(String(10), default="normal")  # low | normal | high | urgent
    assigned_to: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    resolution: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = created()
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    messages: Mapped[list["SupportMessage"]] = relationship(cascade="all, delete-orphan", order_by="SupportMessage.created_at")
    user: Mapped["User"] = relationship("User", lazy="joined", foreign_keys=[user_id])


class SupportMessage(Base):
    __tablename__ = "support_messages"
    id: Mapped[uuid.UUID] = pk()
    ticket_id: Mapped[uuid.UUID] = fk("support_tickets.id")
    sender_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    sender_role: Mapped[str] = mapped_column(String(16), default="customer")
    body: Mapped[str] = mapped_column(String(2000), nullable=False)
    created_at: Mapped[datetime] = created()


class AdminAction(Base):
    __tablename__ = "admin_actions"
    id: Mapped[uuid.UUID] = pk()
    admin_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(40), nullable=False)
    entity_id: Mapped[str | None] = mapped_column(String(64))
    details: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = created()


class PlatformSetting(Base):
    __tablename__ = "platform_settings"
    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(JSONType)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
