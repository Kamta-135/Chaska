"""Automatic offers: evaluation, transparent eligibility explanations."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.models import Offer, Restaurant
from app.services.catalog import _hm, active_offers, ist_now, offer_headline

ZERO = Decimal("0")
CENT = Decimal("0.01")


@dataclass
class OfferResult:
    offer: Offer
    eligible: bool
    discount: Decimal = ZERO
    free_delivery: bool = False
    reason: str = ""  # human readable eligibility explanation


def _in_window(o: Offer, now: datetime) -> bool:
    if not o.time_from or not o.time_to:
        return True
    t = ist_now(now)
    cur = t.hour * 60 + t.minute
    a, b = _hm(o.time_from), _hm(o.time_to)
    return a <= cur < b if a < b else (cur >= a or cur < b)


def evaluate(o: Offer, lines: list, subtotal: Decimal, delivery_fee: Decimal, now: datetime | None = None) -> OfferResult:
    """`lines` are PricedLine-like objects (food_item.id, quantity, unit_price, base_price)."""
    now = now or utcnow()
    res = OfferResult(offer=o, eligible=False)
    if not lines:
        res.reason = "Add items to see if this offer applies."
        return res
    if o.min_order and subtotal < o.min_order:
        res.reason = f"Add ₹{int(o.min_order - subtotal) + (1 if (o.min_order - subtotal) % 1 else 0)} more to unlock this offer."
        return res
    if o.kind in ("time_based",) or (o.time_from and o.time_to):
        if not _in_window(o, now):
            res.reason = f"Valid daily {o.time_from}–{o.time_to} only."
            return res
    item_ids = {str(i) for i in (o.item_ids or [])}
    if o.kind == "flat":
        res.discount = min(o.value, subtotal)
    elif o.kind in ("percent", "time_based"):
        d = subtotal * o.value / Decimal(100)
        if o.max_discount:
            d = min(d, o.max_discount)
        res.discount = d.quantize(CENT)
    elif o.kind == "free_delivery":
        res.free_delivery = delivery_fee > 0
        res.discount = ZERO
    elif o.kind == "bogo":
        per = o.buy_qty + o.get_qty
        total_free = ZERO
        for ln in lines:
            if item_ids and str(ln.food_item.id) not in item_ids:
                continue
            free_units = (ln.quantity // per) * o.get_qty
            total_free += free_units * ln.unit_price
        if total_free <= 0:
            res.reason = f"Add {o.buy_qty + o.get_qty} of an eligible dish (buy {o.buy_qty}, get {o.get_qty} free)."
            return res
        res.discount = total_free.quantize(CENT)
    elif o.kind == "combo":
        need = item_ids
        by_item = {str(ln.food_item.id): ln for ln in lines}
        if not need or not need.issubset(by_item.keys()):
            res.reason = "Add every dish in the combo to unlock this price."
            return res
        sets = min(by_item[i].quantity for i in need)
        separate = sum((by_item[i].unit_price for i in need), ZERO)
        saving = (separate - o.value) * sets
        if saving <= 0:
            res.reason = "Combo doesn't save money for this selection."
            return res
        res.discount = saving.quantize(CENT)
    if res.discount <= 0 and not res.free_delivery:
        res.reason = "This offer doesn't change your total right now."
        return res
    res.eligible = True
    res.reason = "Applied automatically." if not res.free_delivery else "Delivery fee waived."
    return res


def applicable(db: Session, restaurant: Restaurant, now: datetime | None = None, pool: list[Offer] | None = None) -> list[Offer]:
    source = pool if pool is not None else active_offers(db, now)
    return [o for o in source if o.restaurant_id in (None, restaurant.id)]


def best(db: Session, restaurant: Restaurant, lines: list, subtotal: Decimal, delivery_fee: Decimal, now: datetime | None = None, pool: list[Offer] | None = None) -> OfferResult | None:
    best_res: OfferResult | None = None
    best_val = ZERO
    for o in applicable(db, restaurant, now, pool):
        r = evaluate(o, lines, subtotal, delivery_fee, now)
        if not r.eligible:
            continue
        val = r.discount + (delivery_fee if r.free_delivery else ZERO)
        if val > best_val:
            best_val, best_res = val, r
    return best_res


def eligibility(db: Session, restaurant: Restaurant, lines: list, subtotal: Decimal, delivery_fee: Decimal, now: datetime | None = None) -> list[dict]:
    out = []
    for o in applicable(db, restaurant, now):
        r = evaluate(o, lines, subtotal, delivery_fee, now)
        out.append(
            {
                "id": str(o.id),
                "title": o.title,
                "headline": offer_headline(o),
                "eligible": r.eligible,
                "reason": r.reason,
                "discount": float(r.discount),
                "free_delivery": r.free_delivery,
            }
        )
    return out
