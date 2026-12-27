"""Loyalty & engagement: post-delivery rewards, challenges, badges and the Food Passport."""
from __future__ import annotations

import math
import uuid
from collections import Counter
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.models import Challenge, FoodItem, Order, OrderItem, Profile, Review, User, UserBadge, UserChallenge, UserPreference
from app.services import foodcoins, platform
from app.services.notifications import notify

DEFAULT_CHALLENGES = [
    dict(slug="new-cuisines-3", title="Try 3 new cuisines", description="Order from three cuisines you haven't tried before.", kind="new_cuisines", target=3, reward_coins=75, reward_badge="Cuisine Explorer", icon="🧭", sort_order=1),
    dict(slug="healthy-2", title="Order 2 healthy meals", description="Pick two dishes tagged healthy.", kind="healthy_orders", target=2, reward_coins=40, reward_badge=None, reward_coupon={"kind": "flat", "value": 40, "min_order": 249}, icon="🥗", sort_order=2),
    dict(slug="local-5", title="Explore 5 local restaurants", description="Support five independent local kitchens.", kind="local_restaurants", target=5, reward_coins=120, reward_badge="Local Hero", icon="🏘️", sort_order=3),
    dict(slug="group-1", title="Host a group order", description="Bring friends together on one bill.", kind="group_orders", target=1, reward_coins=50, reward_badge=None, icon="👥", sort_order=4),
    dict(slug="orders-10", title="Complete 10 orders", description="Keep the cravings coming.", kind="orders", target=10, reward_coins=100, reward_badge="Regular", reward_coupon={"kind": "free_delivery", "value": 0, "min_order": 149}, icon="🏅", sort_order=5),
    dict(slug="reviews-3", title="Share 3 reviews", description="Help others pick better.", kind="reviews", target=3, reward_coins=45, reward_badge=None, icon="✍️", sort_order=6),
]


def ensure_challenges(db: Session) -> None:
    have = {c.slug for c in db.scalars(select(Challenge))}
    for spec in DEFAULT_CHALLENGES:
        if spec["slug"] not in have:
            db.add(Challenge(**spec))
    db.flush()


def _delivered_orders(db: Session, user_id: uuid.UUID, days: int | None = None, before: Order | None = None) -> list[Order]:
    stmt = select(Order).where(Order.customer_id == user_id, Order.status == "delivered")
    if days:
        stmt = stmt.where(Order.delivered_at >= utcnow() - timedelta(days=days))
    return list(db.scalars(stmt.order_by(Order.delivered_at.asc())))


def _apply(ch: Challenge, uc: UserChallenge, order: Order, prior_cuisines: set[str]) -> None:
    seen = list(uc.seen or [])
    if ch.kind == "new_cuisines":
        for it in order.items:
            if it.cuisine and it.cuisine not in prior_cuisines and it.cuisine not in seen:
                seen.append(it.cuisine)
        uc.progress = len(seen)
    elif ch.kind == "healthy_orders":
        if any("healthy" in (it.tags or []) for it in order.items):
            uc.progress += 1
    elif ch.kind == "local_restaurants":
        rid = str(order.restaurant_id)
        if order.restaurant.is_local and rid not in seen:
            seen.append(rid)
        uc.progress = len(seen)
    elif ch.kind == "orders":
        uc.progress += 1
    elif ch.kind == "group_orders":
        if order.group_order_id:
            uc.progress += 1
    uc.seen = seen


def _complete_if_done(db: Session, ch: Challenge, uc: UserChallenge, user_id: uuid.UUID) -> None:
    if uc.completed_at or uc.progress < ch.target:
        return
    uc.progress = ch.target
    uc.completed_at = utcnow()
    uc.claimed_at = utcnow()
    parts = []
    if ch.reward_coins:
        foodcoins.credit(db, user_id, ch.reward_coins, "challenge", f"Challenge complete: {ch.title}", str(ch.id))
        parts.append(f"{ch.reward_coins} FoodCoins")
    if ch.reward_badge:
        if not db.scalar(select(UserBadge.id).where(UserBadge.user_id == user_id, UserBadge.name == ch.reward_badge)):
            db.add(UserBadge(user_id=user_id, name=ch.reward_badge, icon=ch.icon))
        parts.append(f"“{ch.reward_badge}” badge")
    if ch.reward_coupon:
        c = foodcoins.issue_coupon(db, user_id, ch.reward_coupon, f"Reward: {ch.title}")
        parts.append(f"coupon {c.code}")
    notify(db, user_id, "promotion", f"Challenge complete: {ch.title}", "You earned " + ", ".join(parts) + ".", {"challenge": ch.slug}, external=False)


def user_challenge(db: Session, user_id: uuid.UUID, ch: Challenge) -> UserChallenge:
    uc = db.scalar(select(UserChallenge).where(UserChallenge.user_id == user_id, UserChallenge.challenge_id == ch.id))
    if uc:
        return uc
    uc = UserChallenge(user_id=user_id, challenge_id=ch.id, progress=0, seen=[])
    db.add(uc)
    db.flush()
    # backfill from the last 30 days so new challenges reflect recent activity
    prior: set[str] = set()
    for o in _delivered_orders(db, user_id):
        if o.delivered_at and o.delivered_at >= utcnow() - timedelta(days=30):
            _apply(ch, uc, o, prior)
        prior |= {i.cuisine for i in o.items if i.cuisine}
    if ch.kind == "reviews":
        uc.progress = db.scalar(select(func.count()).select_from(Review).where(Review.customer_id == user_id)) or 0
    return uc


def list_challenges(db: Session, user_id: uuid.UUID) -> list[dict]:
    ensure_challenges(db)
    out = []
    for ch in db.scalars(select(Challenge).where(Challenge.is_active.is_(True)).order_by(Challenge.sort_order)):
        uc = user_challenge(db, user_id, ch)
        out.append(
            {
                "id": str(ch.id),
                "slug": ch.slug,
                "title": ch.title,
                "description": ch.description,
                "kind": ch.kind,
                "icon": ch.icon,
                "target": ch.target,
                "progress": min(uc.progress, ch.target),
                "completed": uc.completed_at is not None,
                "completed_at": uc.completed_at.isoformat() if uc.completed_at else None,
                "reward": {"coins": ch.reward_coins, "badge": ch.reward_badge, "coupon": bool(ch.reward_coupon)},
            }
        )
    return out


def bump(db: Session, user_id: uuid.UUID, kind: str, n: int = 1) -> None:
    ensure_challenges(db)
    for ch in db.scalars(select(Challenge).where(Challenge.kind == kind, Challenge.is_active.is_(True))):
        uc = user_challenge(db, user_id, ch)
        if uc.completed_at:
            continue
        uc.progress += n
        _complete_if_done(db, ch, uc, user_id)


def on_order_delivered(db: Session, order: Order) -> None:
    uid = order.customer_id
    cfg = platform.get_group(db, "foodcoins")
    if order.foodcoins_earned:
        foodcoins.credit(db, uid, order.foodcoins_earned, "order", f"Earned on order {order.order_number}", str(order.id))
    n_delivered = db.scalar(select(func.count()).select_from(Order).where(Order.customer_id == uid, Order.status == "delivered")) or 0
    if n_delivered <= 1:  # this order is already 'delivered' in the session
        if cfg["first_order_bonus"]:
            foodcoins.credit(db, uid, int(cfg["first_order_bonus"]), "order", "First order bonus", str(order.id))
        prof = db.get(Profile, uid)
        if prof and prof.referred_by:
            bonus = int(cfg["referral_bonus"])
            foodcoins.credit(db, uid, bonus, "referral", "Referral bonus – thanks for joining via a friend", str(order.id))
            foodcoins.credit(db, prof.referred_by, bonus, "referral", "Your friend placed their first order", str(order.id))
            notify(db, prof.referred_by, "promotion", "Referral reward unlocked 🎁", f"A friend you invited completed their first order. +{bonus} FoodCoins!", external=False)
    for it in order.items:
        if it.food_item_id:
            fi = db.get(FoodItem, it.food_item_id)
            if fi:
                fi.order_count += it.quantity
    # challenges (cuisines already tried BEFORE this order)
    ensure_challenges(db)
    prior = {
        c
        for (c,) in db.execute(select(OrderItem.cuisine).join(Order, Order.id == OrderItem.order_id).where(Order.customer_id == uid, Order.status == "delivered", Order.id != order.id).distinct())
        if c
    }
    for ch in db.scalars(select(Challenge).where(Challenge.is_active.is_(True))):
        if ch.kind in ("reviews",):
            continue
        existed = db.scalar(select(UserChallenge.id).where(UserChallenge.user_id == uid, UserChallenge.challenge_id == ch.id)) is not None
        uc = user_challenge(db, uid, ch)  # a brand-new row is back-filled from history, which already includes this order
        if uc.completed_at:
            continue
        if existed:
            _apply(ch, uc, order, prior)
        _complete_if_done(db, ch, uc, uid)


# --------------------------------------------------------------------------- passport
LEVEL_TITLES = [(1, "Curious Taster"), (3, "Street Smart"), (5, "Flavour Chaser"), (7, "Palate Pilot"), (9, "Menu Master"), (12, "Chaska Legend")]


def level_title(level: int) -> str:
    t = LEVEL_TITLES[0][1]
    for lvl, name in LEVEL_TITLES:
        if level >= lvl:
            t = name
    return t


def passport(db: Session, user_id: uuid.UUID) -> dict:
    orders = _delivered_orders(db, user_id)
    total_spent = sum(float(o.total) for o in orders)
    cuisines: Counter = Counter()
    dishes: Counter = Counter()
    rests: Counter = Counter()
    spice_levels = []
    monthly: Counter = Counter()
    for o in orders:
        rests[o.restaurant.name] += 1
        monthly[o.delivered_at.strftime("%Y-%m") if o.delivered_at else "n/a"] += 1
        for it in o.items:
            if it.cuisine:
                cuisines[it.cuisine] += it.quantity
            dishes[it.name] += it.quantity
            if it.spice_level and it.spice_level > 0:
                spice_levels.append(it.spice_level)
    reviews = db.scalar(select(func.count()).select_from(Review).where(Review.customer_id == user_id)) or 0
    group_orders = sum(1 for o in orders if o.group_order_id)
    xp = len(orders) * 10 + len(cuisines) * 25 + len(rests) * 10 + reviews * 5 + group_orders * 15
    level = int(math.sqrt(xp / 12)) + 1
    prefs = db.get(UserPreference, user_id)
    if spice_levels:
        avg = sum(spice_levels) / len(spice_levels)
        spice = round(min(5.0, max(1.0, 1 + (avg - 1) * 4 / 3)), 1)
    else:
        spice = float(prefs.spice_level) if prefs else 3.0
    n = len(orders)
    return {
        "orders_completed": n,
        "total_spent": round(total_spent, 2),
        "average_order_value": round(total_spent / n, 2) if n else 0,
        "favorite_cuisine": cuisines.most_common(1)[0][0] if cuisines else None,
        "favorite_restaurant": rests.most_common(1)[0][0] if rests else None,
        "most_ordered_dish": dishes.most_common(1)[0][0] if dishes else None,
        "spice_preference": spice,
        "cuisines": [{"name": k, "count": v} for k, v in cuisines.most_common(10)],
        "cuisines_explored": len(cuisines),
        "restaurants_explored": len(rests),
        "top_dishes": [{"name": k, "count": v} for k, v in dishes.most_common(5)],
        "level": {"level": level, "title": level_title(level), "xp": xp, "xp_for_next": 12 * level * level, "xp_for_current": 12 * (level - 1) ** 2},
        "reviews_written": reviews,
        "group_orders": group_orders,
        "monthly": [{"month": k, "orders": v} for k, v in sorted(monthly.items())][-6:],
        "badges": [{"name": b.name, "icon": b.icon, "earned_at": b.earned_at.isoformat()} for b in db.scalars(select(UserBadge).where(UserBadge.user_id == user_id))],
    }
