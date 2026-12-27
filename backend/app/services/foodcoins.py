"""FoodCoins loyalty: earning, redemption at checkout, rewards catalogue."""
from __future__ import annotations

import uuid
from datetime import timedelta
from decimal import ROUND_DOWN, Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import bad_request, conflict, not_found
from app.core.security import random_code
from app.db.base import utcnow
from app.models import Coupon, FoodcoinsTransaction, FoodcoinsWallet
from app.services import platform

REWARDS = [
    {"id": "flat50", "title": "₹50 off", "description": "On orders above ₹299", "cost": 100, "coupon": {"kind": "flat", "value": 50, "min_order": 299}, "icon": "🎟️"},
    {"id": "free_delivery", "title": "Free delivery", "description": "Waives the delivery fee on one order", "cost": 60, "coupon": {"kind": "free_delivery", "value": 0, "min_order": 149}, "icon": "🛵"},
    {"id": "flat100", "title": "₹100 off", "description": "On orders above ₹499", "cost": 190, "coupon": {"kind": "flat", "value": 100, "min_order": 499}, "icon": "💸"},
    {"id": "pct20", "title": "20% off (up to ₹120)", "description": "On orders above ₹399", "cost": 250, "coupon": {"kind": "percent", "value": 20, "min_order": 399, "max_discount": 120}, "icon": "✨"},
]


def get_wallet(db: Session, user_id: uuid.UUID) -> FoodcoinsWallet:
    w = db.get(FoodcoinsWallet, user_id)
    if not w:
        w = FoodcoinsWallet(user_id=user_id, balance=0, lifetime_earned=0, lifetime_redeemed=0)
        db.add(w)
        db.flush()
    return w


def coin_value(db: Session) -> Decimal:
    return Decimal(str(platform.get_group(db, "foodcoins")["coin_value_inr"]))


def coins_to_inr(db: Session, coins: int) -> Decimal:
    return (coin_value(db) * coins).quantize(Decimal("0.01"))


def earn_for_subtotal(db: Session, subtotal: Decimal) -> int:
    per100 = Decimal(str(platform.get_group(db, "foodcoins")["earn_per_100"]))
    return int((subtotal / Decimal(100) * per100).to_integral_value(rounding=ROUND_DOWN))


def max_redeemable(db: Session, balance: int, subtotal: Decimal) -> int:
    cfg = platform.get_group(db, "foodcoins")
    val = Decimal(str(cfg["coin_value_inr"]))
    cap_by_pct = int((subtotal * Decimal(str(cfg["max_redeem_pct"])) / Decimal(100) / val).to_integral_value(rounding=ROUND_DOWN))
    return max(0, min(balance, cap_by_pct, int(cfg["max_redeem_coins"])))


def credit(db: Session, user_id: uuid.UUID, amount: int, reason: str, description: str = "", ref_id: str | None = None, kind: str = "earn") -> FoodcoinsTransaction | None:
    if amount <= 0:
        return None
    w = get_wallet(db, user_id)
    w.balance += amount
    if kind == "earn":
        w.lifetime_earned += amount
    tx = FoodcoinsTransaction(user_id=user_id, amount=amount, kind=kind, reason=reason, description=description, ref_id=ref_id, balance_after=w.balance)
    db.add(tx)
    db.flush()
    return tx


def debit(db: Session, user_id: uuid.UUID, amount: int, reason: str, description: str = "", ref_id: str | None = None, kind: str = "redeem") -> FoodcoinsTransaction:
    if amount <= 0:
        raise bad_request("invalid_amount", "Amount must be positive.")
    w = get_wallet(db, user_id)
    if w.balance < amount:
        raise conflict("insufficient_foodcoins", "You don't have enough FoodCoins for that.")
    w.balance -= amount
    w.lifetime_redeemed += amount
    tx = FoodcoinsTransaction(user_id=user_id, amount=-amount, kind=kind, reason=reason, description=description, ref_id=ref_id, balance_after=w.balance)
    db.add(tx)
    db.flush()
    return tx


def redeem_reward(db: Session, user_id: uuid.UUID, reward_id: str) -> Coupon:
    reward = next((r for r in REWARDS if r["id"] == reward_id), None)
    if not reward:
        raise not_found("Reward not found.", "reward_not_found")
    debit(db, user_id, reward["cost"], "reward", f"Redeemed: {reward['title']}")
    spec = reward["coupon"]
    coupon = Coupon(
        code=f"KZ-{random_code(6)}",
        title=reward["title"],
        description=f"{reward['description']} · Personal reward coupon",
        kind=spec["kind"],
        value=Decimal(str(spec["value"])),
        min_order=Decimal(str(spec["min_order"])),
        max_discount=Decimal(str(spec["max_discount"])) if spec.get("max_discount") else None,
        assigned_user_id=user_id,
        expires_at=utcnow() + timedelta(days=30),
        usage_limit=1,
        per_user_limit=1,
        is_public=False,
    )
    db.add(coupon)
    db.flush()
    return coupon


def issue_coupon(db: Session, user_id: uuid.UUID, spec: dict, title: str, days: int = 30) -> Coupon:
    coupon = Coupon(
        code=f"KZ-{random_code(6)}",
        title=title,
        description="Reward coupon",
        kind=spec["kind"],
        value=Decimal(str(spec.get("value", 0))),
        min_order=Decimal(str(spec.get("min_order", 0))),
        max_discount=Decimal(str(spec["max_discount"])) if spec.get("max_discount") else None,
        assigned_user_id=user_id,
        expires_at=utcnow() + timedelta(days=days),
        usage_limit=1,
        per_user_limit=1,
        is_public=False,
    )
    db.add(coupon)
    db.flush()
    return coupon


def transactions(db: Session, user_id: uuid.UUID, limit: int = 50, offset: int = 0):
    return db.scalars(
        select(FoodcoinsTransaction).where(FoodcoinsTransaction.user_id == user_id).order_by(FoodcoinsTransaction.created_at.desc()).limit(limit).offset(offset)
    ).all()
