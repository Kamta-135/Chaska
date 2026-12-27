"""Server-side coupon validation. The client never decides whether a coupon is valid."""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.errors import conflict
from app.db.base import utcnow
from app.models import Coupon, CouponUsage, Order, Restaurant, User

ZERO = Decimal("0")
CENT = Decimal("0.01")

MESSAGES = {
    "not_found": "That coupon code doesn't exist.",
    "inactive": "This coupon is no longer active.",
    "expired": "This coupon has expired.",
    "not_started": "This coupon isn't valid yet.",
    "usage_limit": "This coupon has been fully redeemed.",
    "user_limit": "You've already used this coupon the maximum number of times.",
    "first_order_only": "This coupon is only valid on your first order.",
    "restaurant_mismatch": "This coupon isn't valid for this restaurant.",
    "assigned_other": "This coupon belongs to another account.",
    "login_required": "Sign in to use coupons.",
}


@dataclass
class CouponResult:
    code: str
    valid: bool
    coupon: Coupon | None = None
    discount: Decimal = ZERO
    free_delivery: bool = False
    error_code: str | None = None
    message: str = ""

    def to_dict(self) -> dict:
        return {
            "code": self.code,
            "valid": self.valid,
            "discount": float(self.discount),
            "free_delivery": self.free_delivery,
            "error_code": self.error_code,
            "message": self.message,
            "title": self.coupon.title if self.coupon else None,
        }


def _fail(code: str, err: str, coupon: Coupon | None = None, message: str | None = None) -> CouponResult:
    return CouponResult(code=code, valid=False, coupon=coupon, error_code=err, message=message or MESSAGES.get(err, "Coupon can't be applied."))


def is_first_order(db: Session, user_id: uuid.UUID) -> bool:
    n = db.scalar(select(func.count()).select_from(Order).where(Order.customer_id == user_id, Order.status.notin_(("cancelled", "rejected", "pending_payment"))))
    return (n or 0) == 0


def evaluate(
    db: Session,
    code: str,
    user: User | None,
    restaurant: Restaurant | None,
    subtotal_after_offers: Decimal,
    delivery_fee: Decimal,
    now: datetime | None = None,
) -> CouponResult:
    code = (code or "").strip().upper()
    if not user:
        return _fail(code, "login_required")
    c = db.scalar(select(Coupon).where(func.upper(Coupon.code) == code))
    if not c:
        return _fail(code, "not_found")
    now = now or utcnow()
    if not c.is_active:
        return _fail(code, "inactive", c)
    if c.starts_at and c.starts_at > now:
        return _fail(code, "not_started", c)
    if c.expires_at and c.expires_at < now:
        return _fail(code, "expired", c)
    if c.assigned_user_id and c.assigned_user_id != user.id:
        return _fail(code, "assigned_other", c)
    if c.restaurant_id and (not restaurant or c.restaurant_id != restaurant.id):
        return _fail(code, "restaurant_mismatch", c)
    if c.usage_limit is not None and c.used_count >= c.usage_limit:
        return _fail(code, "usage_limit", c)
    used_by_user = db.scalar(select(func.count()).select_from(CouponUsage).where(CouponUsage.coupon_id == c.id, CouponUsage.user_id == user.id)) or 0
    if used_by_user >= c.per_user_limit:
        return _fail(code, "user_limit", c)
    if c.first_order_only and not is_first_order(db, user.id):
        return _fail(code, "first_order_only", c)
    if subtotal_after_offers < c.min_order:
        need = c.min_order - subtotal_after_offers
        return _fail(code, "min_order", c, f"Add ₹{int(need) + (1 if need % 1 else 0)} more to use {c.code} (minimum order ₹{int(c.min_order)}).")

    res = CouponResult(code=c.code, valid=True, coupon=c, message="Coupon applied.")
    if c.kind == "flat":
        res.discount = min(c.value, subtotal_after_offers)
    elif c.kind == "percent":
        d = subtotal_after_offers * c.value / Decimal(100)
        if c.max_discount:
            d = min(d, c.max_discount)
        res.discount = d.quantize(CENT)
    elif c.kind == "free_delivery":
        res.free_delivery = True
        res.message = "Free delivery applied." if delivery_fee > 0 else "Delivery is already free on this order."
    return res


def redeem(db: Session, coupon: Coupon, user_id: uuid.UUID, order_id: uuid.UUID, discount: Decimal) -> None:
    """Atomically bump used_count (guards the global usage limit under concurrency) and log usage."""
    stmt = update(Coupon).where(Coupon.id == coupon.id)
    if coupon.usage_limit is not None:
        stmt = stmt.where(Coupon.used_count < coupon.usage_limit)
    res = db.execute(stmt.values(used_count=Coupon.used_count + 1))
    if res.rowcount == 0:
        raise conflict("coupon_exhausted", "This coupon was just fully redeemed by others.")
    db.add(CouponUsage(coupon_id=coupon.id, user_id=user_id, order_id=order_id, discount=discount))
    db.flush()


def release(db: Session, order_id: uuid.UUID) -> None:
    for u in db.scalars(select(CouponUsage).where(CouponUsage.order_id == order_id)).all():
        db.execute(update(Coupon).where(Coupon.id == u.coupon_id, Coupon.used_count > 0).values(used_count=Coupon.used_count - 1))
        db.delete(u)
    db.flush()
