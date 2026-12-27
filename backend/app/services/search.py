"""Server-side search & discovery: filtering, relevance scoring, sorting, pagination.

Runs over the (small, indexed) candidate set in Python for portability between SQLite and Postgres.
For very large catalogues, replace `_load_items` with a Postgres full-text / pg_trgm query (see database/schema.sql).
"""
from __future__ import annotations

import math
import re
import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.db.base import utcnow
from app.models import Favorite, FoodItem, Order, OrderItem, Restaurant, User, UserPreference
from app.services import catalog, platform
from app.services.catalog import eta_minutes, is_open, is_veg
from app.services.maps import road_km
from app.services.nlp import ParsedQuery

SORTS = {"recommended", "rating", "eta", "price_low", "price_high", "distance"}


@dataclass
class SearchCtx:
    lat: float
    lng: float
    user: User | None = None
    prefs: UserPreference | None = None
    personalize: bool = False
    fav_restaurants: set[str] = field(default_factory=set)
    fav_dishes: set[str] = field(default_factory=set)
    fav_cuisines: set[str] = field(default_factory=set)
    ordered_dishes: Counter = field(default_factory=Counter)
    ordered_cuisines: Counter = field(default_factory=Counter)
    ordered_restaurants: Counter = field(default_factory=Counter)
    offer_map: dict = field(default_factory=dict)
    fees: dict = field(default_factory=dict)
    now: datetime = field(default_factory=utcnow)


def build_ctx(db: Session, user: User | None, lat: float | None, lng: float | None) -> SearchCtx:
    from app.core.config import settings

    ctx = SearchCtx(lat=lat if lat is not None else settings.default_lat, lng=lng if lng is not None else settings.default_lng, user=user)
    ctx.offer_map = catalog.offer_map(db)
    ctx.fees = platform.get_group(db, "fees")
    if user and user.role_name == "customer":
        ctx.prefs = db.get(UserPreference, user.id)
        ctx.personalize = bool(ctx.prefs.personalization) if ctx.prefs else True
        for f in db.scalars(select(Favorite).where(Favorite.user_id == user.id)):
            {"restaurant": ctx.fav_restaurants, "dish": ctx.fav_dishes, "cuisine": ctx.fav_cuisines}[f.kind].add(f.ref)
        if ctx.personalize:
            rows = db.execute(
                select(OrderItem.food_item_id, OrderItem.cuisine, Order.restaurant_id, OrderItem.quantity, Order.placed_at)
                .join(Order, Order.id == OrderItem.order_id)
                .where(Order.customer_id == user.id, Order.status == "delivered")
            ).all()
            now = utcnow()
            for fid, cui, rid, qty, placed in rows:
                age = max(0.0, (now - placed).total_seconds() / 86400) if placed else 30.0
                w = qty * math.exp(-age / 60)  # recent orders weigh more
                if fid:
                    ctx.ordered_dishes[str(fid)] += w
                if cui:
                    ctx.ordered_cuisines[cui] += w
                ctx.ordered_restaurants[str(rid)] += w
    return ctx


# ----------------------------------------------------------------------------- text helpers
def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9 ]+", " ", (s or "").lower())


def _stem(t: str) -> str:
    t = t.lower()
    for suf in ("ies", "es", "s"):
        if len(t) > 4 and t.endswith(suf):
            return t[: -len(suf)] + ("y" if suf == "ies" else "")
    return t


def _haystack(item: FoodItem, r: Restaurant) -> dict[str, str]:
    return {
        "name": _norm(item.name),
        "tags": _norm(" ".join(item.tags or [])),
        "cuisine": _norm(item.cuisine + " " + " ".join(r.cuisines or [])),
        "category": _norm(item.food_category.name if item.food_category else ""),
        "desc": _norm(item.description),
        "rname": _norm(r.name),
    }


def _term_score(term: str, hs: dict[str, str]) -> float:
    t = _stem(_norm(term).strip())
    if not t:
        return 0.0
    s = 0.0
    name = hs["name"]
    if re.search(rf"\b{re.escape(t)}", name) or _stem(name) and t in name:
        s += 4.0 if re.search(rf"\b{re.escape(t)}", name) else 2.5
    if t in hs["tags"]:
        s += 2.5
    if t in hs["cuisine"]:
        s += 2.0
    if t in hs["category"]:
        s += 2.0
    if t in hs["rname"]:
        s += 2.0
    if t in hs["desc"]:
        s += 1.0
    return s


def item_level_match(item: FoodItem, terms: list[str]) -> bool:
    """True when the *dish itself* (not merely its restaurant's name or cuisines) matches a search term."""
    if not terms:
        return True
    hay = _norm(" ".join([item.name, " ".join(item.tags or []), item.cuisine or "", item.food_category.name if item.food_category else "", item.description or ""]))
    return any(_stem(_norm(t).strip()) in hay for t in terms if t)


def item_matches_terms(hs: dict[str, str], terms: list[str]) -> tuple[bool, float]:
    if not terms:
        return True, 0.0
    scores = [_term_score(t, hs) for t in terms]
    return any(s > 0 for s in scores), sum(scores)


# ----------------------------------------------------------------------------- dishes
def _load_items(db: Session) -> list[FoodItem]:
    stmt = (
        select(FoodItem)
        .join(Restaurant, Restaurant.id == FoodItem.restaurant_id)
        .where(Restaurant.status == "approved", FoodItem.is_available.is_(True))
        .options(joinedload(FoodItem.restaurant), joinedload(FoodItem.food_category), joinedload(FoodItem.section), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links))
    )
    return list(db.scalars(stmt).unique())


def diet_ok(item: FoodItem, r: Restaurant, pq: ParsedQuery) -> bool:
    if pq.jain and not (item.jain_available or (("jain_friendly" in (r.tags or [])) and is_veg(item))):
        return False
    if pq.diet == "veg":
        return is_veg(item)
    if pq.diet == "vegan":
        return item.diet == "vegan"
    if pq.diet == "non_veg":
        return item.diet in ("non_veg", "egg")
    if pq.diet == "egg":
        return item.diet == "egg"
    return True


def allergen_ok(item: FoodItem, pq: ParsedQuery) -> bool:
    if not pq.allergens:
        return True
    declared = {a.lower() for a in (item.allergens or [])}
    text = _norm(item.name + " " + item.description)
    for a in pq.allergens:
        if a in declared or (a == "nuts" and ("nut" in declared or "cashew" in declared or "almond" in declared)) or (a == "peanut" and "peanut" in declared):
            return False
        if re.search(rf"\b{a}\b", text):
            return False
    return True


def item_passes(item: FoodItem, r: Restaurant, dist: float, pq: ParsedQuery, ctx: SearchCtx, hs: dict[str, str]) -> tuple[bool, float]:
    """Hard filters. Returns (passes, term_score)."""
    if item.stock_qty is not None and item.stock_qty <= 0:
        return False, 0
    if not diet_ok(item, r, pq) or not allergen_ok(item, pq):
        return False, 0
    if pq.spice_min is not None and item.spice_level < pq.spice_min:
        return False, 0
    if pq.spice_max is not None and item.spice_level > pq.spice_max:
        return False, 0
    price = float(item.price)
    if pq.budget_max is not None:
        qty = math.ceil(pq.people / max(item.serves, 1)) if pq.people else 1
        if price * qty > pq.budget_max:
            return False, 0
    if pq.budget_min is not None and price < pq.budget_min:
        return False, 0
    if pq.cuisines and not (set(pq.cuisines) & ({item.cuisine} | set(r.cuisines or []))):
        return False, 0
    crav = [c for c in pq.cravings if c != "spicy"]
    # cravings are tagged on dishes; "late_night" is a property of the kitchen (restaurant tag), so accept either
    if crav and not (set(crav) & (set(item.tags or []) | set(r.tags or []))):
        return False, 0
    if pq.meal_type == "dessert" and "sweet" not in (item.tags or []) and not (item.food_category and item.food_category.slug in ("desserts", "shakes-drinks")):
        return False, 0
    if pq.max_distance is not None and dist > pq.max_distance:
        return False, 0
    if pq.max_eta is not None and eta_minutes(r, dist, prep=item.prep_time_min) > pq.max_eta:
        return False, 0
    if pq.min_rating is not None and (r.rating_avg or 0) < pq.min_rating:
        return False, 0
    if pq.offers_only and not ((ctx.offer_map.get(r.id) or []) + (ctx.offer_map.get(None) or [])):
        return False, 0
    ok, ts = item_matches_terms(hs, pq.terms)
    if not ok:
        return False, 0
    return True, ts


def relevance(item: FoodItem, r: Restaurant, dist: float, pq: ParsedQuery, ctx: SearchCtx, term_score: float) -> tuple[float, list[str]]:
    reasons: list[str] = []
    s = term_score
    s += (item.rating_avg or r.rating_avg or 0) * 0.5
    s += math.log1p(item.order_count) * 0.25
    s += 0.6 if item.is_bestseller else 0
    s += r.reliability_score * 0.8
    s -= dist * 0.18
    if not is_open(r, ctx.now):
        s -= 6
    for c in pq.cravings:
        if c in (item.tags or []) or c in (r.tags or []):
            s += 1.2
    if ctx.personalize:
        if str(item.id) in ctx.fav_dishes:
            s += 2.0
            reasons.append("One of your favourites")
        if str(r.id) in ctx.fav_restaurants:
            s += 1.0
        if item.cuisine in ctx.fav_cuisines or (ctx.prefs and item.cuisine in (ctx.prefs.favorite_cuisines or [])):
            s += 1.0
            reasons.append(f"You like {item.cuisine}")
        oc = ctx.ordered_cuisines.get(item.cuisine, 0)
        if oc:
            s += min(2.0, math.log1p(oc) * 0.7)
            if oc >= 3:
                reasons.append(f"Because you order {item.cuisine} often")
        if ctx.ordered_dishes.get(str(item.id)):
            s += 0.8
        if ctx.prefs:
            pref = ctx.prefs
            if pref.diet == "veg" and is_veg(item):
                s += 1.0
            elif pref.diet == "veg" and not is_veg(item):
                s -= 3.0
            if pref.diet == "vegan" and item.diet == "vegan":
                s += 1.0
            elif pref.diet == "vegan":
                s -= 3.0
            if item.spice_level and abs(item.spice_level - (pref.spice_level - 1)) <= 1:
                s += 0.5
                if item.spice_level >= 2:
                    reasons.append("Matches your spice preference")
    return s, reasons


def search_dishes(
    db: Session,
    pq: ParsedQuery,
    ctx: SearchCtx,
    *,
    sort: str = "recommended",
    category: str | None = None,
    restaurant_id: str | None = None,
    items: list[FoodItem] | None = None,
) -> list[dict]:
    out = []
    for item in items if items is not None else _load_items(db):
        r = item.restaurant
        if restaurant_id and str(r.id) != restaurant_id:
            continue
        if category and not (item.food_category and item.food_category.slug == category):
            continue
        dist = road_km(ctx.lat, ctx.lng, r.lat, r.lng)
        if dist > r.delivery_radius_km:
            continue
        hs = _haystack(item, r)
        ok, ts = item_passes(item, r, dist, pq, ctx, hs)
        if not ok:
            continue
        score, reasons = relevance(item, r, dist, pq, ctx, ts)
        out.append({"item": item, "score": score, "dist": dist, "reasons": reasons})
    key = {
        "recommended": lambda x: -x["score"],
        "rating": lambda x: (-(x["item"].rating_avg or 0), -x["score"]),
        "eta": lambda x: (eta_minutes(x["item"].restaurant, x["dist"], prep=x["item"].prep_time_min), -x["score"]),
        "price_low": lambda x: (float(x["item"].price), -x["score"]),
        "price_high": lambda x: (-float(x["item"].price), -x["score"]),
        "distance": lambda x: (x["dist"], -x["score"]),
    }[sort if sort in SORTS else "recommended"]
    out.sort(key=key)
    return out


# ----------------------------------------------------------------------------- restaurants
def search_restaurants(
    db: Session,
    pq: ParsedQuery,
    ctx: SearchCtx,
    *,
    sort: str = "recommended",
    veg_only: bool = False,
    open_now: bool = False,
    max_price_for_two: int | None = None,
    dish_matches: dict[str, list[str]] | None = None,
) -> list[dict]:
    rows = db.scalars(select(Restaurant).where(Restaurant.status == "approved")).all()
    out = []
    for r in rows:
        dist = road_km(ctx.lat, ctx.lng, r.lat, r.lng)
        if dist > r.delivery_radius_km:
            continue
        if veg_only and not r.is_veg_only:
            continue
        if open_now and not is_open(r, ctx.now):
            continue
        if max_price_for_two and r.price_for_two > max_price_for_two:
            continue
        if pq.min_rating and (r.rating_avg or 0) < pq.min_rating:
            continue
        if pq.max_distance and dist > pq.max_distance:
            continue
        eta = eta_minutes(r, dist)
        if pq.max_eta and eta > pq.max_eta:
            continue
        if pq.cuisines and not (set(pq.cuisines) & set(r.cuisines or [])):
            continue
        if pq.offers_only and not ((ctx.offer_map.get(r.id) or []) + (ctx.offer_map.get(None) or [])):
            continue
        if pq.diet in ("veg", "vegan") and not r.is_veg_only and dish_matches is not None and str(r.id) not in dish_matches and pq.terms:
            continue
        ts = 0.0
        matched = (dish_matches or {}).get(str(r.id), [])
        if pq.terms:
            hay = _norm(f"{r.name} {' '.join(r.cuisines or [])} {' '.join(r.tags or [])} {r.description}")
            ts = sum(2.5 for t in pq.terms if _stem(t) in hay)
            if not ts and not matched:
                continue
            ts += 1.5 * min(len(matched), 3)
        elif dish_matches is not None and (pq.cravings or pq.spice_min or pq.diet or pq.allergens or pq.budget_max or pq.meal_type) and str(r.id) not in dish_matches:
            continue
        score = ts + (r.rating_avg or 0) * 0.9 + r.reliability_score * 1.5 - dist * 0.25 - eta * 0.02
        if not is_open(r, ctx.now):
            score -= 8
        if ctx.personalize:
            if str(r.id) in ctx.fav_restaurants:
                score += 1.5
            score += min(1.5, math.log1p(ctx.ordered_restaurants.get(str(r.id), 0)) * 0.6)
            if ctx.prefs and set(ctx.prefs.favorite_cuisines or []) & set(r.cuisines or []):
                score += 0.8
            if ctx.prefs and ctx.prefs.diet in ("veg", "vegan") and r.is_veg_only:
                score += 0.6
        if catalog.is_new(r):
            score += 0.3
        out.append({"restaurant": r, "score": score, "dist": dist, "eta": eta, "matched": matched})
    key = {
        "recommended": lambda x: -x["score"],
        "rating": lambda x: (-(x["restaurant"].rating_avg or 0), -x["score"]),
        "eta": lambda x: (x["eta"], -x["score"]),
        "price_low": lambda x: (x["restaurant"].price_for_two, -x["score"]),
        "price_high": lambda x: (-x["restaurant"].price_for_two, -x["score"]),
        "distance": lambda x: (x["dist"], -x["score"]),
    }[sort if sort in SORTS else "recommended"]
    out.sort(key=key)
    return out


def paginate(rows: list, page: int, size: int) -> tuple[list, dict]:
    page, size = max(1, page), max(1, min(size, 50))
    start = (page - 1) * size
    chunk = rows[start : start + size]
    return chunk, {"page": page, "page_size": size, "total": len(rows), "has_more": start + size < len(rows)}


def suggest(db: Session, q: str, ctx: SearchCtx, limit: int = 8) -> list[dict]:
    qn = _norm(q).strip()
    out: list[dict] = []
    if not qn:
        return out
    seen = set()
    for r in db.scalars(select(Restaurant).where(Restaurant.status == "approved")):
        if qn in _norm(r.name):
            out.append({"type": "restaurant", "label": r.name, "sub": ", ".join((r.cuisines or [])[:2]), "id": str(r.id), "slug": r.slug, "emoji": r.emoji})
    cuisines: set[str] = set()
    for it in _load_items(db):
        if qn in _norm(it.name) and it.name.lower() not in seen:
            seen.add(it.name.lower())
            out.append({"type": "dish", "label": it.name, "sub": it.restaurant.name, "id": str(it.id), "emoji": it.emoji})
        if it.cuisine and qn in _norm(it.cuisine):
            cuisines.add(it.cuisine)
    for c in sorted(cuisines):
        out.append({"type": "cuisine", "label": c, "sub": "Cuisine", "emoji": "🍴"})
    return out[:limit]
