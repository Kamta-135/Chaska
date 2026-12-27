"""Pricing engine – the single source of truth for every rupee the customer sees.

    TOTAL = food subtotal
          − offer discount − coupon discount
          + packaging + delivery + platform fee
          + taxes (5% GST on food, 18% GST on delivery/platform fee)
          + tip
          − FoodCoins redeemed

Used by: cart, checkout, order creation, group-order splits, budget mode and the AI assistant.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import bad_request, conflict
from app.models import FoodAddon, FoodItem, FoodItemAddon, FoodItemVariant, Restaurant, User
from app.services import catalog, coupons, foodcoins, offers, platform
from app.services.catalog import is_veg

ZERO = Decimal("0")
CENT = Decimal("0.01")


def q2(v: Decimal) -> Decimal:
    return v.quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass
class PricedLine:
    food_item: FoodItem
    variant: FoodItemVariant | None
    addons: list[FoodAddon]
    quantity: int
    spice_level: int | None
    instructions: str | None
    unit_price: Decimal
    line_total: Decimal
    ref_id: str | None = None  # cart item / group item id
    ordered_by: uuid.UUID | None = None
    issue: str | None = None  # set when a saved selection is no longer valid (add-on removed etc.)

    def to_dict(self) -> dict:
        it = self.food_item
        return {
            "issue": self.issue,
            "id": self.ref_id,
            "food_item_id": str(it.id),
            "name": it.name,
            "emoji": it.emoji,
            "image_url": it.image_url,
            "brand_hue": it.restaurant.brand_hue if it.restaurant else 280,
            "is_veg": is_veg(it),
            "cuisine": it.cuisine,
            "quantity": self.quantity,
            "unit_price": float(self.unit_price),
            "line_total": float(self.line_total),
            "variant": {"id": str(self.variant.id), "name": self.variant.name} if self.variant else None,
            "addons": [{"id": str(a.id), "name": a.name, "price": float(a.price)} for a in self.addons],
            "spice_level": self.spice_level,
            "spice_customizable": it.spice_customizable,
            "instructions": self.instructions,
            "available": it.is_available and (it.stock_qty is None or it.stock_qty >= self.quantity) and not self.issue,
            "stock_qty": it.stock_qty,
            "serves": it.serves,
            "calories": it.calories,
        }


def build_line(
    db: Session,
    item: FoodItem,
    *,
    quantity: int = 1,
    variant_id: uuid.UUID | str | None = None,
    addon_ids: Sequence[uuid.UUID | str] | None = None,
    spice_level: int | None = None,
    instructions: str | None = None,
    ref_id: str | None = None,
    ordered_by: uuid.UUID | None = None,
    check_stock: bool = True,
) -> PricedLine:
    if quantity < 1 or quantity > 25:
        raise bad_request("invalid_quantity", "Quantity must be between 1 and 25.")
    if not item.is_available or (check_stock and item.stock_qty is not None and item.stock_qty < quantity):
        raise conflict("item_unavailable", f"{item.name} is no longer available.", {"item_id": str(item.id)})

    variant = None
    if variant_id:
        variant = next((v for v in item.variants if str(v.id) == str(variant_id)), None)
        if not variant:
            raise bad_request("invalid_variant", "That size/option isn't available for this dish.")
    elif item.variants:
        variant = next((v for v in item.variants if v.is_default), item.variants[0])

    chosen_ids = [str(a) for a in (addon_ids or [])]
    if len(set(chosen_ids)) != len(chosen_ids):
        raise bad_request("invalid_addon", "Duplicate add-ons selected.")
    links = {str(l.addon_id): l for l in item.addon_links}
    addons: list[FoodAddon] = []
    per_group: dict[str, int] = {}
    for aid in chosen_ids:
        link = links.get(aid)
        if not link or not link.addon.is_available:
            raise conflict("invalid_addon", "One of the add-ons is no longer available.", {"addon_id": aid})
        per_group[link.group_name] = per_group.get(link.group_name, 0) + 1
        if per_group[link.group_name] > link.max_select:
            raise bad_request("addon_group_limit", f"You can pick up to {link.max_select} from {link.group_name}.")
        addons.append(link.addon)
    for link in item.addon_links:
        if link.is_required and per_group.get(link.group_name, 0) == 0 and link.addon.is_available:
            raise bad_request("addon_required", f"Please choose an option for {link.group_name}.")

    spice = None
    if item.spice_customizable:
        spice = item.spice_level if spice_level is None else spice_level
        if spice < 0 or spice > 4:
            raise bad_request("invalid_spice", "Spice level must be between 0 and 4.")
    elif spice_level is not None and spice_level != item.spice_level:
        raise bad_request("invalid_spice", "This dish can't be customised for spice.")

    unit = item.price + (variant.price_delta if variant else ZERO) + sum((a.price for a in addons), ZERO)
    unit = q2(unit)
    return PricedLine(item, variant, addons, quantity, spice, (instructions or None), unit, q2(unit * quantity), ref_id, ordered_by)


def fast_line(item: FoodItem, quantity: int = 1, spice_level: int | None = None) -> PricedLine:
    """Unvalidated line with default variant, no add-ons – for planning/estimates only (never for real orders)."""
    variant = next((v for v in item.variants if v.is_default), item.variants[0] if item.variants else None)
    unit = q2(item.price + (variant.price_delta if variant else ZERO))
    spice = (item.spice_level if spice_level is None else spice_level) if item.spice_customizable else None
    return PricedLine(item, variant, [], quantity, spice, None, unit, q2(unit * quantity))


def make_ctx(db: Session, now: datetime | None = None) -> dict:
    return {"cfg": platform.get_all(db), "offers": catalog.active_offers(db, now)}


@dataclass
class Quote:
    lines: list[PricedLine]
    restaurant: Restaurant | None
    distance_km: float
    subtotal: Decimal = ZERO
    offer_discount: Decimal = ZERO
    offer_title: str | None = None
    offer_id: str | None = None
    coupon_discount: Decimal = ZERO
    coupon: coupons.CouponResult | None = None
    foodcoins_used: int = 0
    foodcoins_discount: Decimal = ZERO
    delivery_fee_original: Decimal = ZERO
    delivery_fee: Decimal = ZERO
    packaging_fee: Decimal = ZERO
    platform_fee: Decimal = ZERO
    food_tax: Decimal = ZERO
    service_tax: Decimal = ZERO
    tip: Decimal = ZERO
    total: Decimal = ZERO
    savings: Decimal = ZERO
    eta_min: int = 0
    prep_time_min: int = 0
    min_order: Decimal = ZERO
    meets_min_order: bool = True
    in_range: bool = True
    restaurant_open: bool = True
    coins_available: int = 0
    coins_max: int = 0
    coins_earn: int = 0
    hints: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def taxes(self) -> Decimal:
        return q2(self.food_tax + self.service_tax)

    @property
    def discount_total(self) -> Decimal:
        return q2(self.offer_discount + self.coupon_discount)

    @property
    def payable_blocking_issue(self) -> str | None:
        if not self.lines:
            return "Your cart is empty."
        if not self.restaurant_open:
            return "Restaurant is currently closed."
        if not self.in_range:
            return "This restaurant doesn't deliver to your location."
        if not self.meets_min_order:
            return f"Minimum order is ₹{int(self.min_order)}."
        if any(not l.to_dict()["available"] for l in self.lines):
            return "An item in your cart is no longer available."
        return None

    def to_dict(self) -> dict:
        return {
            "lines": [l.to_dict() for l in self.lines],
            "subtotal": float(self.subtotal),
            "offer": {"id": self.offer_id, "title": self.offer_title, "discount": float(self.offer_discount)} if self.offer_title else None,
            "offer_discount": float(self.offer_discount),
            "coupon": self.coupon.to_dict() if self.coupon else None,
            "coupon_discount": float(self.coupon_discount),
            "foodcoins": {"used": self.foodcoins_used, "discount": float(self.foodcoins_discount), "available": self.coins_available, "max_usable": self.coins_max, "will_earn": self.coins_earn},
            "delivery_fee": float(self.delivery_fee),
            "delivery_fee_original": float(self.delivery_fee_original),
            "packaging_fee": float(self.packaging_fee),
            "platform_fee": float(self.platform_fee),
            "taxes": float(self.taxes),
            "tax_breakdown": {"food_gst": float(self.food_tax), "service_gst": float(self.service_tax)},
            "tip": float(self.tip),
            "total": float(self.total),
            "savings": float(self.savings),
            "distance_km": round(self.distance_km, 1),
            "eta_min": self.eta_min,
            "prep_time_min": self.prep_time_min,
            "min_order": float(self.min_order),
            "meets_min_order": self.meets_min_order,
            "in_range": self.in_range,
            "restaurant_open": self.restaurant_open,
            "hints": self.hints,
            "warnings": self.warnings,
            "blocking_issue": self.payable_blocking_issue,
            "item_count": sum(l.quantity for l in self.lines),
        }


def quote(
    db: Session,
    restaurant: Restaurant | None,
    lines: list[PricedLine],
    *,
    distance_km: float,
    user: User | None = None,
    coupon_code: str | None = None,
    coins: int = 0,
    tip: Decimal | float | int = 0,
    now: datetime | None = None,
    ctx: dict | None = None,
) -> Quote:
    """`ctx` ({"cfg":…, "offers":[…]}) lets bulk callers (AI meal planner) skip repeated DB reads."""
    cfg = ctx["cfg"] if ctx else platform.get_all(db)
    fees, tax = cfg["fees"], cfg["tax"]
    qt = Quote(lines=lines, restaurant=restaurant, distance_km=distance_km)
    if not restaurant or not lines:
        return qt
    qt.subtotal = q2(sum((l.line_total for l in lines), ZERO))
    qt.min_order = restaurant.min_order
    qt.meets_min_order = qt.subtotal >= restaurant.min_order
    qt.restaurant_open = catalog.is_open(restaurant, now)
    qt.in_range = distance_km <= min(restaurant.delivery_radius_km, float(fees["max_delivery_km"]))
    qt.packaging_fee = q2(restaurant.packaging_charge)
    qt.platform_fee = q2(Decimal(str(fees["platform_fee"])))
    qt.delivery_fee_original = catalog.delivery_fee(fees, distance_km)
    qt.delivery_fee = catalog.delivery_fee(fees, distance_km, qt.subtotal)
    prep = max([restaurant.prep_time_min] + [l.food_item.prep_time_min for l in lines])
    qt.prep_time_min = prep
    qt.eta_min = catalog.eta_minutes(restaurant, distance_km, prep=prep, avg_speed=float(cfg["delivery"]["avg_speed_kmh"]))

    # 1. automatic offer
    best = offers.best(db, restaurant, lines, qt.subtotal, qt.delivery_fee, now, ctx.get("offers") if ctx else None)
    if best:
        qt.offer_discount = min(best.discount, qt.subtotal)
        qt.offer_title = best.offer.title
        qt.offer_id = str(best.offer.id)
        if best.free_delivery:
            qt.delivery_fee = ZERO
    after_offer = qt.subtotal - qt.offer_discount

    # 2. coupon (server-side validation)
    if coupon_code:
        res = coupons.evaluate(db, coupon_code, user, restaurant, after_offer, qt.delivery_fee, now)
        qt.coupon = res
        if res.valid:
            qt.coupon_discount = min(res.discount, after_offer)
            if res.free_delivery:
                qt.delivery_fee = ZERO
    after_discounts = after_offer - qt.coupon_discount

    # 3. taxes
    qt.food_tax = q2((after_discounts + qt.packaging_fee) * Decimal(str(tax["food_gst_pct"])) / Decimal(100))
    qt.service_tax = q2((qt.delivery_fee + qt.platform_fee) * Decimal(str(tax["service_gst_pct"])) / Decimal(100))
    qt.tip = q2(Decimal(str(tip or 0)))

    gross = after_discounts + qt.packaging_fee + qt.delivery_fee + qt.platform_fee + qt.taxes + qt.tip

    # 4. FoodCoins (payment-like: applied after tax, capped so total never goes negative)
    if user and user.role_name == "customer":
        wallet = foodcoins.get_wallet(db, user.id)
        qt.coins_available = wallet.balance
        qt.coins_max = foodcoins.max_redeemable(db, wallet.balance, qt.subtotal)
        want = max(0, min(int(coins or 0), qt.coins_max))
        val = foodcoins.coin_value(db)
        if want and val * want > gross:
            want = int(gross / val)
        qt.foodcoins_used = want
        qt.foodcoins_discount = q2(val * want)
    qt.total = q2(max(ZERO, gross - qt.foodcoins_discount))
    qt.coins_earn = foodcoins.earn_for_subtotal(db, after_discounts)
    delivery_saved = qt.delivery_fee_original - qt.delivery_fee
    qt.savings = q2(qt.offer_discount + qt.coupon_discount + qt.foodcoins_discount + delivery_saved)

    # hints
    thr = Decimal(str(fees["free_delivery_above"]))
    if qt.delivery_fee > 0 and qt.subtotal < thr:
        qt.hints.append(f"Add ₹{int(thr - qt.subtotal) + 1} more for free delivery")
    if not qt.meets_min_order:
        qt.warnings.append(f"Minimum order is ₹{int(restaurant.min_order)}")
    if not qt.restaurant_open:
        qt.warnings.append("Restaurant is currently closed.")
    if not qt.in_range:
        qt.warnings.append("This restaurant doesn't deliver to your location.")
    return qt


def restaurant_commission(restaurant: Restaurant, qt_after_offer_subtotal: Decimal) -> Decimal:
    return q2(qt_after_offer_subtotal * restaurant.commission_pct / Decimal(100))
