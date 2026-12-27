from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, JSONType, Money, UTCDateTime, created, fk, pk, utcnow


class Restaurant(Base):
    __tablename__ = "restaurants"
    id: Mapped[uuid.UUID] = pk()
    owner_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    slug: Mapped[str] = mapped_column(String(120), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(140), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    owner_name: Mapped[str] = mapped_column(String(120), default="")
    phone: Mapped[str | None] = mapped_column(String(20))
    email: Mapped[str | None] = mapped_column(String(254))
    cuisines: Mapped[list] = mapped_column(JSONType, default=list)
    tags: Mapped[list] = mapped_column(JSONType, default=list)  # e.g. ["late_night", "family", "jain_friendly"]
    cover_image: Mapped[str | None] = mapped_column(String(500))
    logo_url: Mapped[str | None] = mapped_column(String(500))
    emoji: Mapped[str] = mapped_column(String(8), default="🍽️")  # used by generated artwork when no photo exists
    brand_hue: Mapped[int] = mapped_column(Integer, default=280)
    # location
    address_line: Mapped[str] = mapped_column(String(250), default="")
    area: Mapped[str] = mapped_column(String(100), default="")
    city: Mapped[str] = mapped_column(String(100), default="Indore")
    state: Mapped[str] = mapped_column(String(100), default="Madhya Pradesh")
    pincode: Mapped[str | None] = mapped_column(String(10))
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    # commercial
    price_for_two: Mapped[int] = mapped_column(Integer, default=400)
    is_veg_only: Mapped[bool] = mapped_column(Boolean, default=False)
    is_local: Mapped[bool] = mapped_column(Boolean, default=True)  # independent / local business flag
    prep_time_min: Mapped[int] = mapped_column(Integer, default=20)
    delivery_radius_km: Mapped[float] = mapped_column(Float, default=10.0)
    min_order: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    packaging_charge: Mapped[Decimal] = mapped_column(Money, default=Decimal("10"))
    commission_pct: Mapped[Decimal] = mapped_column(Money, default=Decimal("18"))
    auto_accept: Mapped[bool] = mapped_column(Boolean, default=False)
    # availability
    opens_at: Mapped[str] = mapped_column(String(5), default="10:00")
    closes_at: Mapped[str] = mapped_column(String(5), default="23:00")
    is_paused: Mapped[bool] = mapped_column(Boolean, default=False)  # temporarily not accepting orders
    pause_reason: Mapped[str | None] = mapped_column(String(200))
    # quality signals
    rating_avg: Mapped[float] = mapped_column(Float, default=0)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)
    reliability_score: Mapped[float] = mapped_column(Float, default=0.9)  # 0..1: acceptance + on-time + low cancellations
    # onboarding / compliance (never exposed by public serializers)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)  # pending|approved|rejected|suspended
    status_note: Mapped[str | None] = mapped_column(String(300))
    fssai_no: Mapped[str | None] = mapped_column(String(20))
    gst_no: Mapped[str | None] = mapped_column(String(20))
    pan_no: Mapped[str | None] = mapped_column(String(12))
    bank_account_no: Mapped[str | None] = mapped_column(String(32))
    bank_ifsc: Mapped[str | None] = mapped_column(String(16))
    bank_holder: Mapped[str | None] = mapped_column(String(120))
    created_at: Mapped[datetime] = created()
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    categories: Mapped[list["RestaurantCategory"]] = relationship(back_populates="restaurant", cascade="all, delete-orphan", order_by="RestaurantCategory.sort_order")
    documents: Mapped[list["RestaurantDocument"]] = relationship(back_populates="restaurant", cascade="all, delete-orphan")

    __table_args__ = (Index("ix_restaurants_city_status", "city", "status"),)


class RestaurantStaff(Base):
    __tablename__ = "restaurant_staff"
    id: Mapped[uuid.UUID] = pk()
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id")
    user_id: Mapped[uuid.UUID] = fk("users.id")
    staff_role: Mapped[str] = mapped_column(String(20), default="manager")  # owner | manager | kitchen
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created()
    __table_args__ = (UniqueConstraint("restaurant_id", "user_id", name="uq_staff_restaurant_user"),)


class RestaurantDocument(Base):
    """Compliance documents live in a PRIVATE bucket; only admins can obtain signed URLs."""

    __tablename__ = "restaurant_documents"
    id: Mapped[uuid.UUID] = pk()
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id")
    doc_type: Mapped[str] = mapped_column(String(30), nullable=False)  # fssai | gst | pan | bank_proof | licence | menu
    storage_path: Mapped[str] = mapped_column(String(300), nullable=False)
    original_name: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending | verified | rejected
    reviewed_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    uploaded_at: Mapped[datetime] = created()

    restaurant: Mapped[Restaurant] = relationship(back_populates="documents")


class FoodCategory(Base):
    __tablename__ = "food_categories"
    id: Mapped[uuid.UUID] = pk()
    slug: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    emoji: Mapped[str] = mapped_column(String(8), default="🍽️")
    hue: Mapped[int] = mapped_column(Integer, default=280)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    image_url: Mapped[str | None] = mapped_column(String(500))


class RestaurantCategory(Base):
    """A restaurant's own menu sections (Starters, Mains, Breads...)."""

    __tablename__ = "restaurant_categories"
    id: Mapped[uuid.UUID] = pk()
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id")
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)

    restaurant: Mapped[Restaurant] = relationship(back_populates="categories")
    items: Mapped[list["FoodItem"]] = relationship(back_populates="section")


class FoodItem(Base):
    __tablename__ = "food_items"
    id: Mapped[uuid.UUID] = pk()
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id")
    section_id: Mapped[uuid.UUID | None] = fk("restaurant_categories.id", nullable=True, ondelete="SET NULL")
    food_category_id: Mapped[uuid.UUID | None] = fk("food_categories.id", nullable=True, ondelete="SET NULL")
    name: Mapped[str] = mapped_column(String(140), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    image_url: Mapped[str | None] = mapped_column(String(500))
    emoji: Mapped[str] = mapped_column(String(8), default="🍽️")
    price: Mapped[Decimal] = mapped_column(Money, nullable=False)
    mrp: Mapped[Decimal | None] = mapped_column(Money)
    diet: Mapped[str] = mapped_column(String(10), default="veg")  # veg | non_veg | vegan | egg
    jain_available: Mapped[bool] = mapped_column(Boolean, default=False)
    spice_level: Mapped[int] = mapped_column(Integer, default=0)  # 0 none .. 4 extreme (default heat)
    spice_customizable: Mapped[bool] = mapped_column(Boolean, default=False)
    cuisine: Mapped[str] = mapped_column(String(60), default="")
    tags: Mapped[list] = mapped_column(JSONType, default=list)  # spicy sweet crispy healthy comfort high_protein breakfast late_night
    allergens: Mapped[list] = mapped_column(JSONType, default=list)  # declared by the restaurant (may be incomplete)
    serves: Mapped[int] = mapped_column(Integer, default=1)
    calories: Mapped[int | None] = mapped_column(Integer)
    protein_g: Mapped[float | None] = mapped_column(Float)
    carbs_g: Mapped[float | None] = mapped_column(Float)
    fat_g: Mapped[float | None] = mapped_column(Float)
    prep_time_min: Mapped[int] = mapped_column(Integer, default=15)
    is_available: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    stock_qty: Mapped[int | None] = mapped_column(Integer)  # None = unlimited
    low_stock_threshold: Mapped[int] = mapped_column(Integer, default=5)
    is_bestseller: Mapped[bool] = mapped_column(Boolean, default=False)
    is_recommended: Mapped[bool] = mapped_column(Boolean, default=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    rating_avg: Mapped[float] = mapped_column(Float, default=0)
    order_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = created()
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    restaurant: Mapped[Restaurant] = relationship()
    section: Mapped[RestaurantCategory | None] = relationship(back_populates="items")
    food_category: Mapped[FoodCategory | None] = relationship()
    variants: Mapped[list["FoodItemVariant"]] = relationship(back_populates="item", cascade="all, delete-orphan", order_by="FoodItemVariant.sort_order")
    addon_links: Mapped[list["FoodItemAddon"]] = relationship(back_populates="item", cascade="all, delete-orphan", order_by="FoodItemAddon.sort_order")

    __table_args__ = (
        Index("ix_food_items_restaurant_available", "restaurant_id", "is_available"),
        Index("ix_food_items_category", "food_category_id"),
    )


class FoodItemVariant(Base):
    """Size / portion choices, priced as a delta over the base price."""

    __tablename__ = "food_item_variants"
    id: Mapped[uuid.UUID] = pk()
    food_item_id: Mapped[uuid.UUID] = fk("food_items.id")
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    price_delta: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    calories_delta: Mapped[int] = mapped_column(Integer, default=0)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)

    item: Mapped[FoodItem] = relationship(back_populates="variants")


class FoodAddon(Base):
    """Restaurant-level add-on library (Extra Paneer, Fries, Coke, Cheese dip...)."""

    __tablename__ = "food_addons"
    id: Mapped[uuid.UUID] = pk()
    restaurant_id: Mapped[uuid.UUID] = fk("restaurants.id")
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    price: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    is_veg: Mapped[bool] = mapped_column(Boolean, default=True)
    calories: Mapped[int | None] = mapped_column(Integer)
    is_available: Mapped[bool] = mapped_column(Boolean, default=True)


class FoodItemAddon(Base):
    __tablename__ = "food_item_addons"
    id: Mapped[uuid.UUID] = pk()
    food_item_id: Mapped[uuid.UUID] = fk("food_items.id")
    addon_id: Mapped[uuid.UUID] = fk("food_addons.id")
    group_name: Mapped[str] = mapped_column(String(40), default="Extras")  # Protein | Side | Drink | Extras | Sauce | Dip | Bread
    max_select: Mapped[int] = mapped_column(Integer, default=1)
    is_required: Mapped[bool] = mapped_column(Boolean, default=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)

    item: Mapped[FoodItem] = relationship(back_populates="addon_links")
    addon: Mapped[FoodAddon] = relationship(lazy="joined")

    __table_args__ = (UniqueConstraint("food_item_id", "addon_id", name="uq_item_addon"),)
