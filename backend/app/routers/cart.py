from __future__ import annotations

import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.deps import require_customer
from app.core.errors import ApiError, bad_request, conflict, not_found
from app.core.sanitize import ShortText
from app.db.base import get_db
from app.models import Cart, CartItem, FoodItem, Order, OrderItem, Restaurant, User
from app.routers.common import parse_uuid, resolve_location
from app.services import catalog, coupons, offers, orders as order_svc, pricing
from app.services.catalog import item_dict, is_open, restaurant_dict
from app.services.maps import road_km
from app.services import platform, search

router = APIRouter(prefix="/cart", tags=["cart"])

COMPANION_SECTIONS = {"breads", "sides", "rice & breads", "accompaniments", "drinks", "beverages", "rice", "sides & breads", "bread basket"}


def get_cart(db: Session, user: User) -> Cart:
    cart = db.scalar(select(Cart).where(Cart.user_id == user.id))
    if not cart:
        cart = Cart(user_id=user.id, tip=Decimal("0"), foodcoins_to_redeem=0)
        db.add(cart)
        db.flush()
    return cart


def cart_lines(db: Session, cart: Cart, strict: bool = False) -> list[pricing.PricedLine]:
    lines = []
    for ci in cart.items:
        try:
            ln = pricing.build_line(db, ci.food_item, quantity=ci.quantity, variant_id=ci.variant_id, addon_ids=ci.addon_ids or [], spice_level=ci.spice_level, instructions=ci.instructions, ref_id=str(ci.id), check_stock=strict)
        except ApiError as e:
            if strict:
                raise
            ln = pricing.fast_line(ci.food_item, ci.quantity, ci.spice_level)
            ln.ref_id, ln.instructions, ln.issue = str(ci.id), ci.instructions, e.message
        lines.append(ln)
    return lines


def cart_payload(db: Session, user: User, cart: Cart, lat: float | None, lng: float | None, address_id: str | None = None) -> dict:
    lat, lng, _ = resolve_location(db, user, lat, lng, address_id)
    r = cart.restaurant
    if not cart.items:
        return {"cart": {"id": str(cart.id), "restaurant": None, "coupon_code": None, "tip": 0, "instructions": cart.instructions, "foodcoins_to_redeem": 0, "group_order_id": None}, "quote": pricing.Quote(lines=[], restaurant=None, distance_km=0).to_dict(), "offers": [], "suggestions": []}
    lines = cart_lines(db, cart)
    dist = road_km(lat, lng, r.lat, r.lng)
    qt = pricing.quote(db, r, lines, distance_km=dist, user=user, coupon_code=cart.coupon_code, coins=cart.foodcoins_to_redeem, tip=cart.tip)
    fees = platform.get_group(db, "fees")
    in_cart = {str(l.food_item.id) for l in lines}
    sugg = db.scalars(select(FoodItem).where(FoodItem.restaurant_id == r.id, FoodItem.is_available.is_(True)).options(joinedload(FoodItem.restaurant), joinedload(FoodItem.food_category), joinedload(FoodItem.section), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)).order_by(FoodItem.order_count.desc())).unique().all()
    upsell = [i for i in sugg if str(i.id) not in in_cart and (i.section and i.section.name.lower() in COMPANION_SECTIONS or "sweet" in (i.tags or []))][:4]
    if len(upsell) < 3:
        upsell += [i for i in sugg if str(i.id) not in in_cart and i not in upsell][: 4 - len(upsell)]
    return {
        "cart": {
            "id": str(cart.id),
            "restaurant": restaurant_dict(r, lat=lat, lng=lng, fee_cfg=fees),
            "coupon_code": cart.coupon_code,
            "tip": float(cart.tip),
            "instructions": cart.instructions,
            "foodcoins_to_redeem": cart.foodcoins_to_redeem,
            "group_order_id": str(cart.group_order_id) if cart.group_order_id else None,
        },
        "quote": qt.to_dict(),
        "offers": offers.eligibility(db, r, lines, qt.subtotal, qt.delivery_fee_original),
        "suggestions": [item_dict(i, lat=lat, lng=lng, fee_cfg=fees) for i in upsell],
    }


class AddIn(BaseModel):
    food_item_id: uuid.UUID
    quantity: int = Field(1, ge=1, le=25)
    variant_id: uuid.UUID | None = None
    addon_ids: list[uuid.UUID] = Field(default_factory=list, max_length=12)
    spice_level: int | None = Field(None, ge=0, le=4)
    instructions: ShortText | None = Field(None, max_length=300)
    replace: bool = False


class PatchIn(BaseModel):
    quantity: int | None = Field(None, ge=0, le=25)
    variant_id: uuid.UUID | None = None
    addon_ids: list[uuid.UUID] | None = Field(None, max_length=12)
    spice_level: int | None = Field(None, ge=0, le=4)
    instructions: ShortText | None = Field(None, max_length=300)


class MetaIn(BaseModel):
    tip: float | None = Field(None, ge=0, le=500)
    instructions: ShortText | None = Field(None, max_length=300)
    coins: int | None = Field(None, ge=0, le=100000)


class CouponIn(BaseModel):
    code: ShortText = Field(min_length=2, max_length=40)


Loc = dict


def _loc(lat: float | None = Query(None), lng: float | None = Query(None), address_id: str | None = Query(None)) -> Loc:
    return {"lat": lat, "lng": lng, "address_id": address_id}


@router.get("")
def read_cart(loc: Loc = Depends(_loc), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    cart = get_cart(db, user)
    payload = cart_payload(db, user, cart, **loc)
    db.commit()
    return payload


@router.post("/items", status_code=201)
def add_item(body: AddIn, loc: Loc = Depends(_loc), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    item = db.scalar(select(FoodItem).where(FoodItem.id == body.food_item_id).options(joinedload(FoodItem.restaurant), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)))
    if not item:
        raise not_found("This dish isn't available.", "food_not_found")
    r = item.restaurant
    if r.status != "approved":
        raise conflict("restaurant_unavailable", "This restaurant isn't accepting orders right now.")
    if not is_open(r):
        raise conflict("restaurant_closed", "Restaurant is currently closed.", {"opens_at": r.opens_at})
    cart = get_cart(db, user)
    if cart.group_order_id:
        raise conflict("group_cart", "This cart belongs to a group order. Manage it from the group order page.")
    if cart.items and cart.restaurant_id != r.id:
        if not body.replace:
            raise conflict("cart_restaurant_conflict", f"Your cart has items from {cart.restaurant.name}. Start a new cart from {r.name}?", {"current_restaurant": cart.restaurant.name, "new_restaurant": r.name})
        for ci in list(cart.items):
            db.delete(ci)
        cart.coupon_code, cart.foodcoins_to_redeem = None, 0
        db.flush()
        db.refresh(cart)
    line = pricing.build_line(db, item, quantity=body.quantity, variant_id=body.variant_id, addon_ids=body.addon_ids, spice_level=body.spice_level, instructions=body.instructions)  # validates
    cart.restaurant_id = r.id
    addon_ids = sorted(str(a.id) for a in line.addons)
    for ci in cart.items:  # merge identical selections
        if ci.food_item_id == item.id and ci.variant_id == (line.variant.id if line.variant else None) and sorted(ci.addon_ids or []) == addon_ids and ci.spice_level == line.spice_level and (ci.instructions or None) == (body.instructions or None):
            ci.quantity = min(25, ci.quantity + body.quantity)
            break
    else:
        db.add(CartItem(cart_id=cart.id, food_item_id=item.id, variant_id=line.variant.id if line.variant else None, quantity=body.quantity, spice_level=line.spice_level, addon_ids=addon_ids, instructions=body.instructions))
    db.flush()
    db.refresh(cart)
    payload = cart_payload(db, user, cart, **loc)
    db.commit()
    return payload


@router.patch("/items/{item_id}")
def update_item(item_id: str, body: PatchIn, loc: Loc = Depends(_loc), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    cart = get_cart(db, user)
    ci = next((c for c in cart.items if str(c.id) == item_id), None)
    if not ci:
        raise not_found("That item isn't in your cart.", "cart_item_not_found")
    if body.quantity == 0:
        db.delete(ci)
    else:
        fields = body.model_fields_set
        new = dict(quantity=body.quantity or ci.quantity, variant_id=body.variant_id if "variant_id" in fields else ci.variant_id, addon_ids=body.addon_ids if "addon_ids" in fields and body.addon_ids is not None else ci.addon_ids, spice_level=body.spice_level if "spice_level" in fields else ci.spice_level, instructions=body.instructions if "instructions" in fields else ci.instructions)
        item = db.scalar(select(FoodItem).where(FoodItem.id == ci.food_item_id).options(selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)))
        line = pricing.build_line(db, item, quantity=new["quantity"], variant_id=new["variant_id"], addon_ids=new["addon_ids"] or [], spice_level=new["spice_level"], instructions=new["instructions"])
        ci.quantity, ci.variant_id = new["quantity"], line.variant.id if line.variant else None
        ci.addon_ids, ci.spice_level, ci.instructions = sorted(str(a.id) for a in line.addons), line.spice_level, new["instructions"]
    db.flush()
    db.refresh(cart)
    if not cart.items:
        cart.restaurant_id, cart.coupon_code, cart.foodcoins_to_redeem = None, None, 0
    payload = cart_payload(db, user, cart, **loc)
    db.commit()
    return payload


@router.delete("/items/{item_id}")
def remove_item(item_id: str, loc: Loc = Depends(_loc), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    return update_item(item_id, PatchIn(quantity=0), loc, user, db)


@router.delete("")
def clear_cart(user: User = Depends(require_customer), db: Session = Depends(get_db)):
    cart = get_cart(db, user)
    for ci in list(cart.items):
        db.delete(ci)
    cart.restaurant_id, cart.coupon_code, cart.foodcoins_to_redeem, cart.tip, cart.instructions, cart.group_order_id = None, None, 0, Decimal("0"), None, None
    db.commit()
    return {"ok": True}


@router.put("/meta")
def update_meta(body: MetaIn, loc: Loc = Depends(_loc), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    cart = get_cart(db, user)
    fields = body.model_fields_set
    if "tip" in fields and body.tip is not None:
        cart.tip = Decimal(str(body.tip))
    if "instructions" in fields:
        cart.instructions = body.instructions or None
    if "coins" in fields and body.coins is not None:
        cart.foodcoins_to_redeem = body.coins
    payload = cart_payload(db, user, cart, **loc)
    # persist the clamped coin value the pricing engine accepted
    cart.foodcoins_to_redeem = payload["quote"]["foodcoins"]["used"]
    db.commit()
    return payload


@router.post("/coupon")
def apply_coupon(body: CouponIn, loc: Loc = Depends(_loc), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    cart = get_cart(db, user)
    if not cart.items:
        raise bad_request("cart_empty", "Add items before applying a coupon.")
    cart.coupon_code = body.code.strip().upper()
    payload = cart_payload(db, user, cart, **loc)
    res = payload["quote"]["coupon"]
    if not res or not res["valid"]:
        cart.coupon_code = None
        db.commit()
        raise bad_request(res["error_code"] if res else "coupon_invalid", res["message"] if res else "Coupon can't be applied.", res)
    db.commit()
    return payload


@router.delete("/coupon")
def remove_coupon(loc: Loc = Depends(_loc), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    cart = get_cart(db, user)
    cart.coupon_code = None
    payload = cart_payload(db, user, cart, **loc)
    db.commit()
    return payload
