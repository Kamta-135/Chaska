"""Restaurant portal, part 2: menu (sections, dishes, variants, add-ons), inventory, offers and coupons."""
from __future__ import annotations

import re
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.core.deps import RestaurantContext, get_manager_ctx, get_restaurant_ctx
from app.core.errors import bad_request, conflict, not_found
from app.core.sanitize import ShortText
from app.db.base import get_db, utcnow
from app.models import Coupon, CouponUsage, FoodAddon, FoodCategory, FoodItem, FoodItemAddon, FoodItemVariant, Offer, RestaurantCategory
from app.routers.common import parse_uuid
from app.routers.public import clear_caches
from app.services import catalog
from app.services.catalog import offer_headline

router = APIRouter(prefix="/restaurant-portal", tags=["restaurant-portal"])
IMG_RE = r"^(/media/|https://)[^\s\"'<>]{1,480}$"
DIETS = ("veg", "non_veg", "vegan", "egg")


# =============================================================================================== sections
def _section(s: RestaurantCategory, count: int = 0) -> dict:
    return {"id": str(s.id), "name": s.name, "sort_order": s.sort_order, "is_active": s.is_active, "item_count": count}


class SectionIn(BaseModel):
    name: ShortText = Field(min_length=2, max_length=80)
    is_active: bool = True


def _own_section(db: Session, ctx: RestaurantContext, sid: str) -> RestaurantCategory:
    s = db.get(RestaurantCategory, parse_uuid(sid, "section"))
    if not s or s.restaurant_id != ctx.restaurant.id:
        raise not_found("Menu section not found.", "section_not_found")
    return s


@router.post("/menu/sections", status_code=201)
def create_section(body: SectionIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    if db.scalar(select(RestaurantCategory.id).where(RestaurantCategory.restaurant_id == ctx.restaurant.id, func.lower(RestaurantCategory.name) == body.name.lower())):
        raise conflict("section_exists", "You already have a section with this name.")
    nxt = (db.scalar(select(func.max(RestaurantCategory.sort_order)).where(RestaurantCategory.restaurant_id == ctx.restaurant.id)) or 0) + 1
    s = RestaurantCategory(restaurant_id=ctx.restaurant.id, name=body.name, sort_order=nxt, is_active=body.is_active)
    db.add(s)
    db.commit()
    clear_caches()
    return {"section": _section(s)}


@router.put("/menu/sections/{section_id}")
def update_section(section_id: str, body: SectionIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    s = _own_section(db, ctx, section_id)
    dupe = db.scalar(select(RestaurantCategory.id).where(RestaurantCategory.restaurant_id == ctx.restaurant.id, func.lower(RestaurantCategory.name) == body.name.lower(), RestaurantCategory.id != s.id))
    if dupe:
        raise conflict("section_exists", "You already have a section with this name.")
    s.name, s.is_active = body.name, body.is_active
    db.commit()
    clear_caches()
    return {"section": _section(s)}


class ReorderIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=100)


@router.post("/menu/sections/reorder")
def reorder_sections(body: ReorderIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    secs = {s.id: s for s in db.scalars(select(RestaurantCategory).where(RestaurantCategory.restaurant_id == ctx.restaurant.id))}
    for i, sid in enumerate(body.ids):
        if sid in secs:
            secs[sid].sort_order = i
    db.commit()
    clear_caches()
    return {"ok": True}


@router.delete("/menu/sections/{section_id}")
def delete_section(section_id: str, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    s = _own_section(db, ctx, section_id)
    n = db.scalar(select(func.count()).select_from(FoodItem).where(FoodItem.section_id == s.id)) or 0
    if n:
        raise conflict("section_not_empty", f"Move or delete the {n} dish(es) in this section first.")
    db.delete(s)
    db.commit()
    clear_caches()
    return {"ok": True}


# =============================================================================================== add-on library
def _addon(a: FoodAddon) -> dict:
    return {"id": str(a.id), "name": a.name, "price": float(a.price), "is_veg": a.is_veg, "calories": a.calories, "is_available": a.is_available}


class AddonIn(BaseModel):
    name: ShortText = Field(min_length=2, max_length=80)
    price: float = Field(ge=0, le=5000)
    is_veg: bool = True
    calories: int | None = Field(None, ge=0, le=3000)
    is_available: bool = True


def _own_addon(db: Session, ctx: RestaurantContext, aid: str) -> FoodAddon:
    a = db.get(FoodAddon, parse_uuid(aid, "add-on"))
    if not a or a.restaurant_id != ctx.restaurant.id:
        raise not_found("Add-on not found.", "addon_not_found")
    return a


@router.get("/menu/addons")
def list_addons(ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    rows = db.scalars(select(FoodAddon).where(FoodAddon.restaurant_id == ctx.restaurant.id).order_by(FoodAddon.name)).all()
    return {"items": [_addon(a) for a in rows]}


@router.post("/menu/addons", status_code=201)
def create_addon(body: AddonIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    a = FoodAddon(restaurant_id=ctx.restaurant.id, name=body.name, price=Decimal(str(body.price)), is_veg=body.is_veg, calories=body.calories, is_available=body.is_available)
    db.add(a)
    db.commit()
    clear_caches()
    return {"addon": _addon(a)}


@router.put("/menu/addons/{addon_id}")
def update_addon(addon_id: str, body: AddonIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    a = _own_addon(db, ctx, addon_id)
    a.name, a.price, a.is_veg, a.calories, a.is_available = body.name, Decimal(str(body.price)), body.is_veg, body.calories, body.is_available
    db.commit()
    clear_caches()
    return {"addon": _addon(a)}


@router.delete("/menu/addons/{addon_id}")
def delete_addon(addon_id: str, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    a = _own_addon(db, ctx, addon_id)
    for link in db.scalars(select(FoodItemAddon).where(FoodItemAddon.addon_id == a.id)):
        db.delete(link)
    db.delete(a)
    db.commit()
    clear_caches()
    return {"ok": True}


# =============================================================================================== dishes
def manage_item_dict(i: FoodItem) -> dict:
    return {
        "id": str(i.id),
        "name": i.name,
        "description": i.description,
        "image_url": i.image_url,
        "emoji": i.emoji,
        "price": float(i.price),
        "mrp": float(i.mrp) if i.mrp else None,
        "diet": i.diet,
        "jain_available": i.jain_available,
        "spice_level": i.spice_level,
        "spice_customizable": i.spice_customizable,
        "cuisine": i.cuisine,
        "tags": i.tags or [],
        "allergens": i.allergens or [],
        "serves": i.serves,
        "calories": i.calories,
        "protein_g": i.protein_g,
        "carbs_g": i.carbs_g,
        "fat_g": i.fat_g,
        "prep_time_min": i.prep_time_min,
        "is_available": i.is_available,
        "stock_qty": i.stock_qty,
        "low_stock_threshold": i.low_stock_threshold,
        "is_low_stock": i.stock_qty is not None and i.stock_qty <= i.low_stock_threshold,
        "is_bestseller": i.is_bestseller,
        "is_recommended": i.is_recommended,
        "rating": round(i.rating_avg or 0, 1),
        "order_count": i.order_count,
        "section_id": str(i.section_id) if i.section_id else None,
        "food_category_id": str(i.food_category_id) if i.food_category_id else None,
        "variants": [{"id": str(v.id), "name": v.name, "price_delta": float(v.price_delta), "calories_delta": v.calories_delta, "is_default": v.is_default} for v in i.variants],
        "addons": [{"addon_id": str(l.addon_id), "name": l.addon.name, "price": float(l.addon.price), "group_name": l.group_name, "max_select": l.max_select, "is_required": l.is_required} for l in i.addon_links],
        "updated_at": i.updated_at.isoformat() if i.updated_at else None,
    }


class VariantIn(BaseModel):
    name: ShortText = Field(min_length=1, max_length=60)
    price_delta: float = Field(0, ge=-5000, le=5000)
    calories_delta: int = Field(0, ge=-2000, le=5000)
    is_default: bool = False


class AddonLinkIn(BaseModel):
    addon_id: uuid.UUID
    group_name: ShortText = Field("Extras", max_length=40)
    max_select: int = Field(1, ge=1, le=10)
    is_required: bool = False


class ItemIn(BaseModel):
    name: ShortText = Field(min_length=2, max_length=140)
    description: ShortText = Field("", max_length=1000)
    price: float = Field(gt=0, le=20000)
    mrp: float | None = Field(None, gt=0, le=20000)
    diet: Literal["veg", "non_veg", "vegan", "egg"] = "veg"
    jain_available: bool = False
    spice_level: int = Field(0, ge=0, le=4)
    spice_customizable: bool = False
    cuisine: ShortText = Field("", max_length=60)
    tags: list[str] = Field(default_factory=list, max_length=12)
    allergens: list[str] = Field(default_factory=list, max_length=14)
    serves: int = Field(1, ge=1, le=20)
    calories: int | None = Field(None, ge=0, le=5000)
    protein_g: float | None = Field(None, ge=0, le=300)
    carbs_g: float | None = Field(None, ge=0, le=600)
    fat_g: float | None = Field(None, ge=0, le=300)
    prep_time_min: int = Field(15, ge=1, le=120)
    is_available: bool = True
    stock_qty: int | None = Field(None, ge=0, le=100000)
    low_stock_threshold: int = Field(5, ge=0, le=1000)
    is_bestseller: bool = False
    is_recommended: bool = False
    section_id: uuid.UUID | None = None
    food_category_id: uuid.UUID | None = None
    emoji: str = Field("🍽️", max_length=8)
    image_url: str | None = Field(None, pattern=IMG_RE)
    variants: list[VariantIn] = Field(default_factory=list, max_length=8)
    addons: list[AddonLinkIn] = Field(default_factory=list, max_length=20)

    @field_validator("tags", "allergens")
    @classmethod
    def _norm(cls, v):
        return sorted({re.sub(r"\s+", "_", t.strip().lower())[:30] for t in v if t and t.strip()})

    @model_validator(mode="after")
    def _check(self):
        if self.mrp is not None and self.mrp < self.price:
            raise ValueError("MRP can't be lower than the selling price.")
        if self.variants and sum(1 for v in self.variants if v.is_default) > 1:
            raise ValueError("Only one variant can be the default.")
        return self


def _apply_item(db: Session, ctx: RestaurantContext, item: FoodItem, body: ItemIn) -> None:
    r = ctx.restaurant
    if r.is_veg_only and body.diet in ("non_veg", "egg"):
        raise bad_request("veg_only_restaurant", "This is a vegetarian-only restaurant. Choose Veg or Vegan.")
    if body.section_id:
        _own_section(db, ctx, str(body.section_id))
    if body.food_category_id and not db.get(FoodCategory, body.food_category_id):
        raise bad_request("invalid_category", "Choose a valid category.")
    lib = {a.id: a for a in db.scalars(select(FoodAddon).where(FoodAddon.restaurant_id == r.id))}
    for l in body.addons:
        if l.addon_id not in lib:
            raise bad_request("invalid_addon", "One of the selected add-ons doesn't belong to your restaurant.")
    if len({l.addon_id for l in body.addons}) != len(body.addons):
        raise bad_request("duplicate_addon", "An add-on can only be attached once per dish.")
    for f in ("name", "description", "diet", "jain_available", "spice_level", "spice_customizable", "cuisine", "tags", "allergens", "serves", "calories", "protein_g", "carbs_g", "fat_g", "prep_time_min", "is_available", "stock_qty", "low_stock_threshold", "is_bestseller", "is_recommended", "section_id", "food_category_id", "emoji", "image_url"):
        setattr(item, f, getattr(body, f))
    item.price = Decimal(str(body.price))
    item.mrp = Decimal(str(body.mrp)) if body.mrp else None
    item.variants[:] = []
    item.addon_links[:] = []
    db.flush()
    for i, v in enumerate(body.variants):
        item.variants.append(FoodItemVariant(name=v.name, price_delta=Decimal(str(v.price_delta)), calories_delta=v.calories_delta, is_default=v.is_default, sort_order=i))
    for i, l in enumerate(body.addons):
        item.addon_links.append(FoodItemAddon(addon_id=l.addon_id, group_name=l.group_name, max_select=l.max_select, is_required=l.is_required, sort_order=i))


def _own_item(db: Session, ctx: RestaurantContext, iid: str) -> FoodItem:
    i = db.scalar(select(FoodItem).where(FoodItem.id == parse_uuid(iid, "dish")).options(selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)))
    if not i or i.restaurant_id != ctx.restaurant.id:
        raise not_found("Dish not found.", "food_not_found")
    return i


@router.get("/menu")
def get_menu(ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    rid = ctx.restaurant.id
    sections = db.scalars(select(RestaurantCategory).where(RestaurantCategory.restaurant_id == rid).order_by(RestaurantCategory.sort_order)).all()
    items = db.scalars(select(FoodItem).where(FoodItem.restaurant_id == rid).options(selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)).order_by(FoodItem.sort_order, FoodItem.name)).unique().all()
    by_sec: dict[uuid.UUID | None, list[FoodItem]] = {}
    for i in items:
        by_sec.setdefault(i.section_id, []).append(i)
    out = [{**_section(s, len(by_sec.get(s.id, []))), "items": [manage_item_dict(i) for i in by_sec.get(s.id, [])]} for s in sections]
    if by_sec.get(None):
        out.append({"id": None, "name": "Uncategorised", "sort_order": 999, "is_active": True, "item_count": len(by_sec[None]), "items": [manage_item_dict(i) for i in by_sec[None]]})
    cats = db.scalars(select(FoodCategory).order_by(FoodCategory.sort_order)).all()
    return {
        "sections": out,
        "addons": [_addon(a) for a in db.scalars(select(FoodAddon).where(FoodAddon.restaurant_id == rid).order_by(FoodAddon.name))],
        "categories": [{"id": str(c.id), "slug": c.slug, "name": c.name, "emoji": c.emoji} for c in cats],
        "stats": {"total": len(items), "available": sum(1 for i in items if i.is_available), "out_of_stock": sum(1 for i in items if not i.is_available or (i.stock_qty is not None and i.stock_qty == 0)), "low_stock": sum(1 for i in items if i.stock_qty is not None and 0 < i.stock_qty <= i.low_stock_threshold)},
    }


@router.post("/menu/items", status_code=201)
def create_item(body: ItemIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    item = FoodItem(restaurant_id=ctx.restaurant.id, name=body.name, price=Decimal(str(body.price)))
    db.add(item)
    db.flush()
    _apply_item(db, ctx, item, body)
    if not item.cuisine and ctx.restaurant.cuisines:
        item.cuisine = ctx.restaurant.cuisines[0]
    db.commit()
    db.refresh(item)
    clear_caches()
    return {"item": manage_item_dict(item)}


@router.get("/menu/items/{item_id}")
def get_item(item_id: str, ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    return {"item": manage_item_dict(_own_item(db, ctx, item_id))}


@router.put("/menu/items/{item_id}")
def update_item(item_id: str, body: ItemIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    item = _own_item(db, ctx, item_id)
    _apply_item(db, ctx, item, body)
    db.commit()
    db.refresh(item)
    clear_caches()
    return {"item": manage_item_dict(item)}


@router.delete("/menu/items/{item_id}")
def delete_item(item_id: str, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    """Dishes with order history are archived (unavailable) rather than deleted so past orders stay intact."""
    item = _own_item(db, ctx, item_id)
    from app.models import CartItem, OrderItem

    if db.scalar(select(func.count()).select_from(OrderItem).where(OrderItem.food_item_id == item.id)):
        item.is_available = False
        db.commit()
        clear_caches()
        return {"ok": True, "archived": True, "message": "This dish has order history, so it was marked unavailable instead of deleted. Past orders keep their details."}
    for ci in db.scalars(select(CartItem).where(CartItem.food_item_id == item.id)):
        db.delete(ci)
    db.delete(item)
    db.commit()
    clear_caches()
    return {"ok": True, "archived": False}


class AvailabilityIn(BaseModel):
    is_available: bool


@router.patch("/menu/items/{item_id}/availability")
def toggle_item(item_id: str, body: AvailabilityIn, ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    item = _own_item(db, ctx, item_id)
    item.is_available = body.is_available
    db.commit()
    clear_caches()
    return {"item": manage_item_dict(item)}


# =============================================================================================== inventory
class InventoryIn(BaseModel):
    stock_qty: int | None = Field(None, ge=0, le=100000)
    low_stock_threshold: int | None = Field(None, ge=0, le=1000)
    is_available: bool | None = None
    unlimited: bool = False


@router.get("/inventory")
def inventory(status: str = Query("all", pattern="^(all|low|out|unlimited)$"), ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    items = db.scalars(select(FoodItem).where(FoodItem.restaurant_id == ctx.restaurant.id).order_by(FoodItem.name)).unique().all()
    def row(i: FoodItem) -> dict:
        state = "unlimited" if i.stock_qty is None else "out" if i.stock_qty == 0 or not i.is_available else "low" if i.stock_qty <= i.low_stock_threshold else "ok"
        if i.stock_qty is None and not i.is_available:
            state = "out"
        return {"id": str(i.id), "name": i.name, "emoji": i.emoji, "diet": i.diet, "price": float(i.price), "stock_qty": i.stock_qty, "low_stock_threshold": i.low_stock_threshold, "is_available": i.is_available, "state": state, "order_count": i.order_count}
    rows = [row(i) for i in items]
    if status != "all":
        rows = [r for r in rows if r["state"] == status]
    allrows = [row(i) for i in items]
    return {"items": rows, "summary": {"total": len(allrows), "low": sum(1 for r in allrows if r["state"] == "low"), "out": sum(1 for r in allrows if r["state"] == "out"), "unlimited": sum(1 for r in allrows if r["state"] == "unlimited")}}


@router.put("/inventory/{item_id}")
def update_inventory(item_id: str, body: InventoryIn, ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    item = _own_item(db, ctx, item_id)
    fields = body.model_fields_set
    if body.unlimited:
        item.stock_qty = None
    elif "stock_qty" in fields and body.stock_qty is not None:
        item.stock_qty = body.stock_qty
        if body.stock_qty > 0 and "is_available" not in fields:
            item.is_available = True  # restocking brings the dish back
    if body.low_stock_threshold is not None:
        item.low_stock_threshold = body.low_stock_threshold
    if body.is_available is not None:
        item.is_available = body.is_available
    db.commit()
    clear_caches()
    return {"item": manage_item_dict(item)}


# =============================================================================================== offers
def _offer(o: Offer) -> dict:
    now = utcnow()
    live = o.is_active and (not o.starts_at or o.starts_at <= now) and (not o.expires_at or o.expires_at > now)
    return {
        "id": str(o.id),
        "title": o.title,
        "description": o.description,
        "kind": o.kind,
        "headline": offer_headline(o),
        "value": float(o.value),
        "min_order": float(o.min_order),
        "max_discount": float(o.max_discount) if o.max_discount else None,
        "buy_qty": o.buy_qty,
        "get_qty": o.get_qty,
        "item_ids": o.item_ids or [],
        "time_from": o.time_from,
        "time_to": o.time_to,
        "starts_at": o.starts_at.isoformat() if o.starts_at else None,
        "expires_at": o.expires_at.isoformat() if o.expires_at else None,
        "is_active": o.is_active,
        "is_live": live,
        "funded_by": o.funded_by,
        "created_at": o.created_at.isoformat(),
    }


class OfferIn(BaseModel):
    title: ShortText = Field(min_length=3, max_length=120)
    description: ShortText = Field("", max_length=300)
    kind: Literal["flat", "percent", "combo", "bogo", "free_delivery", "time_based"]
    value: float = Field(0, ge=0, le=20000)
    min_order: float = Field(0, ge=0, le=20000)
    max_discount: float | None = Field(None, gt=0, le=20000)
    buy_qty: int = Field(1, ge=1, le=10)
    get_qty: int = Field(1, ge=1, le=10)
    item_ids: list[uuid.UUID] = Field(default_factory=list, max_length=30)
    time_from: str | None = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    time_to: str | None = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    starts_at: datetime | None = None
    expires_at: datetime | None = None
    is_active: bool = True

    @model_validator(mode="after")
    def _check(self):
        if self.kind in ("percent", "time_based") and not (1 <= self.value <= 90):
            raise ValueError("Percentage offers must be between 1% and 90%.")
        if self.kind in ("flat", "combo") and self.value <= 0:
            raise ValueError("Enter the discount amount in ₹.")
        if self.kind == "time_based" and not (self.time_from and self.time_to):
            raise ValueError("Time-based offers need a start and end time.")
        if self.kind == "combo" and len(self.item_ids) < 2:
            raise ValueError("A combo needs at least two dishes.")
        if self.kind == "bogo" and not self.item_ids:
            raise ValueError("Choose the dishes this buy-one-get-one applies to.")
        if self.starts_at and self.expires_at and self.expires_at <= self.starts_at:
            raise ValueError("The end date must be after the start date.")
        return self


def _own_offer(db: Session, ctx: RestaurantContext, oid: str) -> Offer:
    o = db.get(Offer, parse_uuid(oid, "offer"))
    if not o or o.restaurant_id != ctx.restaurant.id:
        raise not_found("Offer not found.", "offer_not_found")
    return o


def _fill_offer(db: Session, ctx: RestaurantContext, o: Offer, b: OfferIn) -> None:
    if b.item_ids:
        found = set(db.scalars(select(FoodItem.id).where(FoodItem.restaurant_id == ctx.restaurant.id, FoodItem.id.in_(b.item_ids))))
        if len(found) != len(set(b.item_ids)):
            raise bad_request("invalid_items", "Some selected dishes don't belong to your restaurant.")
    o.title, o.description, o.kind = b.title, b.description, b.kind
    o.value, o.min_order = Decimal(str(b.value)), Decimal(str(b.min_order))
    o.max_discount = Decimal(str(b.max_discount)) if b.max_discount else None
    o.buy_qty, o.get_qty, o.item_ids = b.buy_qty, b.get_qty, [str(i) for i in b.item_ids]
    o.time_from, o.time_to = (b.time_from, b.time_to) if b.kind == "time_based" else (None, None)
    o.starts_at, o.expires_at, o.is_active = b.starts_at, b.expires_at, b.is_active
    o.funded_by = "restaurant"  # only admins can create platform-funded offers


@router.get("/offers")
def list_offers(ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    rows = db.scalars(select(Offer).where(Offer.restaurant_id == ctx.restaurant.id).order_by(Offer.created_at.desc())).all()
    return {"items": [_offer(o) for o in rows]}


@router.post("/offers", status_code=201)
def create_offer(body: OfferIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    o = Offer(restaurant_id=ctx.restaurant.id, title=body.title, kind=body.kind, created_by=ctx.user.id)
    _fill_offer(db, ctx, o, body)
    db.add(o)
    db.commit()
    clear_caches()
    return {"offer": _offer(o)}


@router.put("/offers/{offer_id}")
def update_offer(offer_id: str, body: OfferIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    o = _own_offer(db, ctx, offer_id)
    _fill_offer(db, ctx, o, body)
    db.commit()
    clear_caches()
    return {"offer": _offer(o)}


@router.patch("/offers/{offer_id}/active")
def toggle_offer(offer_id: str, body: AvailabilityIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    o = _own_offer(db, ctx, offer_id)
    o.is_active = body.is_available
    db.commit()
    clear_caches()
    return {"offer": _offer(o)}


@router.delete("/offers/{offer_id}")
def delete_offer(offer_id: str, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    o = _own_offer(db, ctx, offer_id)
    db.delete(o)
    db.commit()
    clear_caches()
    return {"ok": True}


# =============================================================================================== coupons
def _coupon(c: Coupon) -> dict:
    now = utcnow()
    return {
        "id": str(c.id),
        "code": c.code,
        "title": c.title,
        "description": c.description,
        "kind": c.kind,
        "value": float(c.value),
        "min_order": float(c.min_order),
        "max_discount": float(c.max_discount) if c.max_discount else None,
        "first_order_only": c.first_order_only,
        "usage_limit": c.usage_limit,
        "per_user_limit": c.per_user_limit,
        "used_count": c.used_count,
        "starts_at": c.starts_at.isoformat() if c.starts_at else None,
        "expires_at": c.expires_at.isoformat() if c.expires_at else None,
        "is_active": c.is_active,
        "is_public": c.is_public,
        "is_live": c.is_active and (not c.starts_at or c.starts_at <= now) and (not c.expires_at or c.expires_at > now) and (c.usage_limit is None or c.used_count < c.usage_limit),
    }


class CouponIn(BaseModel):
    code: str = Field(min_length=3, max_length=20, pattern=r"^[A-Za-z0-9]+$")
    title: ShortText = Field("", max_length=120)
    description: ShortText = Field("", max_length=300)
    kind: Literal["flat", "percent", "free_delivery"]
    value: float = Field(0, ge=0, le=20000)
    min_order: float = Field(0, ge=0, le=20000)
    max_discount: float | None = Field(None, gt=0, le=20000)
    first_order_only: bool = False
    usage_limit: int | None = Field(None, ge=1, le=1000000)
    per_user_limit: int = Field(1, ge=1, le=50)
    starts_at: datetime | None = None
    expires_at: datetime | None = None
    is_active: bool = True
    is_public: bool = True

    @model_validator(mode="after")
    def _check(self):
        if self.kind == "percent" and not (1 <= self.value <= 90):
            raise ValueError("Percentage coupons must be between 1% and 90%.")
        if self.kind == "flat" and self.value <= 0:
            raise ValueError("Enter the discount amount in ₹.")
        if self.starts_at and self.expires_at and self.expires_at <= self.starts_at:
            raise ValueError("The end date must be after the start date.")
        return self


def _own_coupon(db: Session, ctx: RestaurantContext, cid: str) -> Coupon:
    c = db.get(Coupon, parse_uuid(cid, "coupon"))
    if not c or c.restaurant_id != ctx.restaurant.id:
        raise not_found("Coupon not found.", "coupon_not_found")
    return c


def _fill_coupon(c: Coupon, b: CouponIn) -> None:
    c.title = b.title or f"{b.code.upper()} coupon"
    c.description, c.kind = b.description, b.kind
    c.value, c.min_order = Decimal(str(b.value)), Decimal(str(b.min_order))
    c.max_discount = Decimal(str(b.max_discount)) if b.max_discount else None
    c.first_order_only, c.usage_limit, c.per_user_limit = b.first_order_only, b.usage_limit, b.per_user_limit
    c.starts_at, c.expires_at, c.is_active, c.is_public = b.starts_at, b.expires_at, b.is_active, b.is_public


@router.get("/coupons")
def list_coupons(ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    rows = db.scalars(select(Coupon).where(Coupon.restaurant_id == ctx.restaurant.id).order_by(Coupon.created_at.desc())).all()
    return {"items": [_coupon(c) for c in rows]}


@router.post("/coupons", status_code=201)
def create_coupon(body: CouponIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    code = body.code.upper()
    if db.scalar(select(Coupon.id).where(Coupon.code == code)):
        raise conflict("coupon_code_taken", "This coupon code is already in use. Try another.")
    c = Coupon(code=code, restaurant_id=ctx.restaurant.id, created_by=ctx.user.id, kind=body.kind)
    _fill_coupon(c, body)
    db.add(c)
    db.commit()
    clear_caches()
    return {"coupon": _coupon(c)}


@router.put("/coupons/{coupon_id}")
def update_coupon(coupon_id: str, body: CouponIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    c = _own_coupon(db, ctx, coupon_id)
    if body.code.upper() != c.code:
        raise bad_request("code_immutable", "A coupon's code can't be changed. Create a new coupon instead.")
    _fill_coupon(c, body)
    db.commit()
    clear_caches()
    return {"coupon": _coupon(c)}


@router.patch("/coupons/{coupon_id}/active")
def toggle_coupon(coupon_id: str, body: AvailabilityIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    c = _own_coupon(db, ctx, coupon_id)
    c.is_active = body.is_available
    db.commit()
    clear_caches()
    return {"coupon": _coupon(c)}


@router.delete("/coupons/{coupon_id}")
def delete_coupon(coupon_id: str, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    c = _own_coupon(db, ctx, coupon_id)
    if db.scalar(select(func.count()).select_from(CouponUsage).where(CouponUsage.coupon_id == c.id)):
        c.is_active = False
        db.commit()
        clear_caches()
        return {"ok": True, "archived": True, "message": "This coupon was already used, so it was deactivated instead of deleted."}
    db.delete(c)
    db.commit()
    clear_caches()
    return {"ok": True, "archived": False}
