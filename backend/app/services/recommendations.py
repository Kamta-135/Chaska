"""Personalised recommendations.

Signals used (all first-party & explicit): order history, favourites, saved preferences, budget, cuisine, time of day,
location and ratings. Deliberately NOT used: anything that would infer sensitive traits (health conditions, religion, etc.).
Diet is only honoured when the customer *chose* it in their preferences. Customers can view/edit preferences,
turn personalisation off, and clear their history at any time.
"""
from __future__ import annotations

import math
import uuid
from datetime import datetime

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.models import FoodItem, Order, OrderItem, Recommendation, User
from app.services import search
from app.services.catalog import ist_now, is_open, is_veg
from app.services.nlp import ParsedQuery

DAYPART_TAGS = {
    "breakfast": ({"breakfast", "comfort"}, "Perfect for breakfast"),
    "lunch": ({"comfort", "high_protein", "healthy"}, "A great lunch pick"),
    "snack": ({"crispy", "sweet", "spicy"}, "Ideal evening snack"),
    "dinner": ({"comfort", "spicy", "high_protein"}, "A great dinner pick"),
    "late_night": ({"late_night", "crispy", "sweet"}, "Great for late-night cravings"),
}


def daypart(now: datetime | None = None) -> str:
    h = ist_now(now).hour
    if 5 <= h < 11:
        return "breakfast"
    if 11 <= h < 16:
        return "lunch"
    if 16 <= h < 19:
        return "snack"
    if 19 <= h < 23:
        return "dinner"
    return "late_night"


def trending_counts(db: Session, days: int = 14) -> dict[str, int]:
    from datetime import timedelta

    since = utcnow() - timedelta(days=days)
    rows = db.execute(
        select(OrderItem.food_item_id, func.sum(OrderItem.quantity)).join(Order, Order.id == OrderItem.order_id).where(Order.placed_at >= since, Order.status == "delivered", OrderItem.food_item_id.is_not(None)).group_by(OrderItem.food_item_id)
    ).all()
    return {str(fid): int(n) for fid, n in rows}


def recommend(db: Session, user: User | None, lat: float | None, lng: float | None, limit: int = 12, *, persist: bool = False, exclude_ids: set[str] | None = None) -> list[dict]:
    ctx = search.build_ctx(db, user, lat, lng)
    items = search._load_items(db)
    trend = trending_counts(db)
    max_trend = max(trend.values(), default=1)
    part = daypart(ctx.now)
    tags, part_reason = DAYPART_TAGS[part]
    pq = ParsedQuery()
    prefs = ctx.prefs if ctx.personalize else None
    if prefs:
        if prefs.diet in ("veg", "vegan"):
            pq.diet = prefs.diet
        if prefs.jain:
            pq.jain = True
        for a in prefs.allergies or []:
            for canon in ("peanut", "nuts", "dairy", "gluten", "egg", "soy", "shellfish", "sesame"):
                if canon in str(a).lower() and canon not in pq.allergens:
                    pq.allergens.append(canon)
    rows = []
    for it in items:
        r = it.restaurant
        if not is_open(r, ctx.now) or (exclude_ids and str(it.id) in exclude_ids):
            continue
        if not search.diet_ok(it, r, pq) or not search.allergen_ok(it, pq):
            continue
        from app.services.maps import road_km

        dist = road_km(ctx.lat, ctx.lng, r.lat, r.lng)
        if dist > min(r.delivery_radius_km, 8):
            continue
        score = (it.rating_avg or r.rating_avg or 0) * 0.6 + r.reliability_score + math.log1p(it.order_count) * 0.2 - dist * 0.2
        score += 1.5 * (trend.get(str(it.id), 0) / max_trend)
        reasons: list[str] = []
        overlap = tags & set(it.tags or [])
        if overlap:
            score += 1.0
            reasons.append(part_reason)
        if ctx.personalize:
            if str(it.id) in ctx.fav_dishes:
                score += 2.5
                reasons.insert(0, "One of your favourites")
            oc = ctx.ordered_cuisines.get(it.cuisine, 0)
            if oc:
                score += min(2.5, math.log1p(oc) * 0.9)
                if oc >= 2:
                    reasons.insert(0, f"Because you order {it.cuisine} often")
            if prefs:
                if it.cuisine in (prefs.favorite_cuisines or []):
                    score += 1.2
                    reasons.append(f"You said you like {it.cuisine}")
                if it.spice_level and abs(it.spice_level - (prefs.spice_level - 1)) <= 0:
                    score += 0.6
                    reasons.append("Matches your spice preference")
                if prefs.default_budget and float(it.price) <= prefs.default_budget * 0.7:
                    score += 0.4
            if ctx.ordered_dishes.get(str(it.id), 0) >= 2:
                score -= 0.6  # nudge towards discovery instead of only repeats
        if trend.get(str(it.id), 0) >= max_trend * 0.6:
            reasons.append("Trending near you")
        if not reasons:
            reasons.append("Popular near you" if it.order_count > 50 else "Highly rated nearby")
        rows.append({"item": it, "score": score, "dist": dist, "reasons": reasons})
    rows.sort(key=lambda x: -x["score"])
    picked, per_rest = [], {}
    for row in rows:  # diversity: at most 2 dishes per restaurant
        rid = str(row["item"].restaurant_id)
        if per_rest.get(rid, 0) >= 2:
            continue
        per_rest[rid] = per_rest.get(rid, 0) + 1
        picked.append(row)
        if len(picked) >= limit:
            break
    if persist and user:
        db.execute(delete(Recommendation).where(Recommendation.user_id == user.id))
        for row in picked:
            db.add(Recommendation(user_id=user.id, food_item_id=row["item"].id, restaurant_id=row["item"].restaurant_id, score=row["score"], reason=row["reasons"][0], context={"daypart": part}))
    return picked
