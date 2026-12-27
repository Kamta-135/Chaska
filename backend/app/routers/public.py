"""Public/customer-facing discovery: config, home, restaurants, dishes, categories, search, offers, maps, AI."""
from __future__ import annotations

import time
import uuid
from copy import deepcopy
from datetime import timedelta

from cachetools import TTLCache
from fastapi import APIRouter, Depends, File, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.config import settings
from app.core.deps import get_current_user, get_optional_user
from app.core.errors import bad_request, not_found
from app.core.sanitize import ShortText
from app.db.base import get_db, utcnow
from app.models import Cart, Coupon, FoodCategory, FoodItem, Offer, Order, OrderItem, Restaurant, RestaurantCategory, Review, SearchHistory, User
from app.routers.common import Pager, find_restaurant, page_response, parse_uuid, resolve_location
from app.services import ai, catalog, coupons, engagement, meal_planner, nlp, orders as order_svc, platform, pricing, recommendations, search
from app.services.maps import get_maps
from app.services.catalog import item_dict, offer_headline, restaurant_dict

router = APIRouter(tags=["discovery"])
_cache: TTLCache = TTLCache(maxsize=512, ttl=30)


def clear_caches() -> None:
    _cache.clear()


def _dish_rows(rows: list[dict], ctx: search.SearchCtx, with_reason: bool = False) -> list[dict]:
    out = []
    for r in rows:
        d = item_dict(r["item"], lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees)
        if with_reason:
            d["reason"] = (r.get("reasons") or [None])[0]
        out.append(d)
    return out


# ------------------------------------------------------------------------------------------------ meta
@router.get("/meta/config")
def public_config(db: Session = Depends(get_db)):
    """Everything the frontend needs to know about the deployment. Only PUBLIC values are returned."""
    from app.services.payments import MockProvider, RazorpayProvider

    pf = platform.get_group(db, "platform")

    cfg = {
        "demo_mode": settings.demo_mode,
        "auth_provider": settings.auth_provider,
        "payments": (MockProvider() if settings.use_mock_payments else RazorpayProvider()).public_config(),
        "maps_provider": "demo" if settings.demo_mode else settings.maps_provider,
        "ai_engine": "gemini" if settings.gemini_api_key else "chaska-rules",
        "default_location": {"name": "Vijay Nagar", "city": settings.default_city, "lat": settings.default_lat, "lng": settings.default_lng},
        "google_login": settings.auth_provider == "supabase" or settings.demo_mode,
        "otp_login": True,
        "platform": {"maintenance": bool(pf["maintenance"]), "support_phone": pf["support_phone"], "support_email": pf["support_email"]},
    }
    if settings.demo_mode:
        cfg["demo_accounts"] = [
            {"role": "customer", "email": "customer@chaska.demo", "password": "Demo@1234", "name": "Aarav Sharma"},
            {"role": "restaurant", "email": "restaurant@chaska.demo", "password": "Demo@1234", "name": "Imran Qureshi (Bhawarkuan Biryani House)"},
            {"role": "delivery", "email": "delivery@chaska.demo", "password": "Demo@1234", "name": "Ramesh Yadav"},
            {"role": "admin", "email": "admin@chaska.demo", "password": "Demo@1234", "name": "Chaska Admin"},
        ]
        cfg["demo_otp"] = settings.otp_demo_code
    return cfg


@router.get("/health")
def health(db: Session = Depends(get_db)):
    db.execute(select(1))
    return {"status": "ok", "demo_mode": settings.demo_mode, "time": utcnow().isoformat()}


# ------------------------------------------------------------------------------------------------ categories
@router.get("/categories")
def categories(db: Session = Depends(get_db)):
    key = ("categories",)
    if key in _cache:
        return _cache[key]
    counts = dict(db.execute(select(FoodItem.food_category_id, func.count()).join(Restaurant, Restaurant.id == FoodItem.restaurant_id).where(FoodItem.is_available.is_(True), Restaurant.status == "approved").group_by(FoodItem.food_category_id)).all())
    out = {"items": [{"id": str(c.id), "slug": c.slug, "name": c.name, "emoji": c.emoji, "hue": c.hue, "image_url": c.image_url, "dish_count": counts.get(c.id, 0)} for c in db.scalars(select(FoodCategory).order_by(FoodCategory.sort_order))]}
    _cache[key] = out
    return out


QUICK_CRAVINGS = [
    {"key": "spicy", "label": "Spicy", "emoji": "🌶️", "hue": 8},
    {"key": "sweet", "label": "Sweet", "emoji": "🍰", "hue": 330},
    {"key": "crispy", "label": "Crispy", "emoji": "🍟", "hue": 42},
    {"key": "healthy", "label": "Healthy", "emoji": "🥗", "hue": 140},
    {"key": "comfort", "label": "Comfort Food", "emoji": "🍲", "hue": 24},
    {"key": "high_protein", "label": "High Protein", "emoji": "💪", "hue": 210},
    {"key": "breakfast", "label": "Breakfast", "emoji": "🥞", "hue": 50},
    {"key": "late_night", "label": "Late Night", "emoji": "🌙", "hue": 260},
]


# ------------------------------------------------------------------------------------------------ home
@router.get("/home")
def home(lat: float | None = None, lng: float | None = None, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    ctx = search.build_ctx(db, user, lat, lng)
    pub_key = ("home-public", round(ctx.lat, 2), round(ctx.lng, 2))
    if pub_key not in _cache:
        empty = nlp.ParsedQuery()
        rests = search.search_restaurants(db, empty, ctx, sort="recommended")
        by_dist = sorted(rests, key=lambda r: (not catalog.is_open(r["restaurant"]), r["dist"]))
        trend = recommendations.trending_counts(db)
        items = search._load_items(db)
        open_items = [i for i in items if catalog.is_open(i.restaurant) and (i.stock_qty is None or i.stock_qty > 0)]
        by_trend = sorted(open_items, key=lambda i: (-trend.get(str(i.id), 0), -i.order_count))
        budget = sorted([i for i in open_items if float(i.price) <= 199 and (i.rating_avg or 0) >= 4.0], key=lambda i: (-(i.rating_avg or 0), float(i.price)))
        popular = sorted(open_items, key=lambda i: -i.order_count)
        offs = [o for o in catalog.active_offers(db)]
        rnames = {r.id: r for r in db.scalars(select(Restaurant))}
        pub = {
            "quick_cravings": QUICK_CRAVINGS,
            "near_you": [restaurant_dict(r["restaurant"], lat=ctx.lat, lng=ctx.lng, offers=ctx.offer_map, fee_cfg=ctx.fees) for r in by_dist[:8]],
            "trending": [item_dict(i, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in by_trend[:10]],
            "budget_meals": [item_dict(i, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in budget[:10]],
            "popular_dishes": [item_dict(i, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in popular[:10]],
            "new_restaurants": [restaurant_dict(r["restaurant"], lat=ctx.lat, lng=ctx.lng, offers=ctx.offer_map, fee_cfg=ctx.fees) for r in sorted([x for x in rests if catalog.is_new(x["restaurant"])], key=lambda x: x["restaurant"].created_at, reverse=True)[:8]],
            "top_rated": [restaurant_dict(r["restaurant"], lat=ctx.lat, lng=ctx.lng, offers=ctx.offer_map, fee_cfg=ctx.fees) for r in sorted(rests, key=lambda x: -(x["restaurant"].rating_avg or 0))[:8]],
            "offers": [_offer_card(o, rnames) for o in offs[:8]],
        }
        _cache[pub_key] = pub
    out = deepcopy(_cache[pub_key])
    recs = recommendations.recommend(db, user, ctx.lat, ctx.lng, limit=10)
    out["recommended"] = [{**item_dict(r["item"], lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees), "reason": r["reasons"][0]} for r in recs]
    out["personalized"] = bool(user and ctx.personalize)
    out["recently_ordered"], out["passport"], out["active_order"] = [], None, None
    if user and user.role_name == "customer":
        rows = db.execute(select(OrderItem.food_item_id, func.max(Order.placed_at)).join(Order, Order.id == OrderItem.order_id).where(Order.customer_id == user.id, Order.status == "delivered", OrderItem.food_item_id.is_not(None)).group_by(OrderItem.food_item_id).order_by(func.max(Order.placed_at).desc()).limit(8)).all()
        ids = [r[0] for r in rows]
        if ids:
            by_id = {i.id: i for i in db.scalars(select(FoodItem).where(FoodItem.id.in_(ids)).options(joinedload(FoodItem.restaurant), joinedload(FoodItem.food_category), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links))).unique()}
            out["recently_ordered"] = [item_dict(by_id[i], lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in ids if i in by_id]
        p = engagement.passport(db, user.id)
        out["passport"] = {k: p[k] for k in ("orders_completed", "cuisines_explored", "favorite_cuisine", "spice_preference", "level", "cuisines")} | {"cuisines": p["cuisines"][:3]}
        active = db.scalar(select(Order).where(Order.customer_id == user.id, Order.status.in_(order_svc.ACTIVE)).order_by(Order.created_at.desc()))
        if active:
            out["active_order"] = order_svc.order_dict(db, active, "customer", detail=False)
    return out


def _offer_card(o: Offer, rnames: dict) -> dict:
    r = rnames.get(o.restaurant_id)
    terms = []
    if o.min_order:
        terms.append(f"Minimum order ₹{int(o.min_order)}")
    if o.max_discount:
        terms.append(f"Maximum discount ₹{int(o.max_discount)}")
    if o.time_from and o.time_to:
        terms.append(f"Valid daily {o.time_from}–{o.time_to}")
    if o.expires_at:
        terms.append(f"Valid till {o.expires_at.astimezone(catalog.IST).strftime('%d %b')}")
    terms.append("Funded by " + ("Chaska" if o.funded_by == "platform" else (r.name if r else "the restaurant")))
    terms.append("Applied automatically at checkout")
    return {
        "id": str(o.id),
        "title": o.title,
        "headline": offer_headline(o),
        "description": o.description,
        "kind": o.kind,
        "restaurant": {"id": str(r.id), "slug": r.slug, "name": r.name, "emoji": r.emoji, "brand_hue": r.brand_hue} if r else None,
        "terms": terms,
        "expires_at": o.expires_at.isoformat() if o.expires_at else None,
    }


# ------------------------------------------------------------------------------------------------ restaurants
@router.get("/restaurants")
def list_restaurants(
    q: str | None = Query(None, max_length=200),
    lat: float | None = None,
    lng: float | None = None,
    cuisine: list[str] | None = Query(None),
    veg_only: bool = False,
    min_rating: float | None = Query(None, ge=0, le=5),
    max_price_for_two: int | None = Query(None, ge=0),
    max_eta: int | None = Query(None, ge=0),
    max_distance: float | None = Query(None, ge=0),
    offers: bool = False,
    open_now: bool = False,
    sort: str = "recommended",
    pager: Pager = Depends(),
    user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    ctx = search.build_ctx(db, user, lat, lng)
    pq = nlp.parse_query(q or "")
    nlp.merge_filters(pq, {"cuisine": cuisine, "min_rating": min_rating, "max_eta": max_eta, "max_distance": max_distance, "offers": offers})
    dish_matches = None
    if pq.terms or pq.cravings or pq.spice_min or pq.diet or pq.meal_type:
        dish_matches = {}
        for row in search.search_dishes(db, pq, ctx):
            dish_matches.setdefault(str(row["item"].restaurant_id), []).append(row["item"].name)
    rows = search.search_restaurants(db, pq, ctx, sort=sort, veg_only=veg_only, open_now=open_now, max_price_for_two=max_price_for_two, dish_matches=dish_matches)
    chunk, meta = search.paginate(rows, pager.page, pager.size)
    items = []
    for r in chunk:
        d = restaurant_dict(r["restaurant"], lat=ctx.lat, lng=ctx.lng, offers=ctx.offer_map, fee_cfg=ctx.fees)
        d["matched_dishes"] = r["matched"][:3]
        items.append(d)
    return {"items": items, **meta, "understood": pq.chips()}


@router.get("/restaurants/{ref}")
def restaurant_detail(ref: str, lat: float | None = None, lng: float | None = None, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    r = find_restaurant(db, ref)
    if r.status != "approved":
        owner_view = user and (user.role_name == "admin" or r.owner_id == user.id)
        if not owner_view:
            raise not_found("This restaurant isn't available right now.", "restaurant_not_found")
    ctx = search.build_ctx(db, user, lat, lng)
    items = db.scalars(select(FoodItem).where(FoodItem.restaurant_id == r.id).options(joinedload(FoodItem.food_category), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)).order_by(FoodItem.sort_order, FoodItem.name)).unique().all()
    sections = []
    for sec in db.scalars(select(RestaurantCategory).where(RestaurantCategory.restaurant_id == r.id, RestaurantCategory.is_active.is_(True)).order_by(RestaurantCategory.sort_order)):
        its = [i for i in items if i.section_id == sec.id]
        if its:
            sections.append({"id": str(sec.id), "name": sec.name, "items": [item_dict(i, restaurant=r, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in its]})
    loose = [i for i in items if i.section_id is None]
    if loose:
        sections.append({"id": "other", "name": "More", "items": [item_dict(i, restaurant=r, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in loose]})
    avail = [i for i in items if i.is_available]
    rows = db.execute(select(func.avg(Review.rating_food), func.avg(Review.rating_packaging), func.avg(Review.rating_restaurant), func.avg(Review.rating_delivery), func.count()).where(Review.restaurant_id == r.id, Review.status == "published")).one()
    dist = dict(db.execute(select(Review.rating_overall, func.count()).where(Review.restaurant_id == r.id, Review.status == "published").group_by(Review.rating_overall)).all())
    rn = {r.id: r}
    offs = [_offer_card(o, {**rn}) for o in catalog.active_offers(db) if o.restaurant_id in (None, r.id)]
    return {
        "restaurant": restaurant_dict(r, lat=ctx.lat, lng=ctx.lng, offers=ctx.offer_map, fee_cfg=ctx.fees, detail=True),
        "sections": sections,
        "bestsellers": [item_dict(i, restaurant=r, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in sorted([i for i in avail if i.is_bestseller], key=lambda x: -x.order_count)[:6]],
        "recommended": [item_dict(i, restaurant=r, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in [i for i in avail if i.is_recommended][:6]],
        "customizable": [item_dict(i, restaurant=r, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in [i for i in avail if i.addon_links or i.variants or i.spice_customizable][:6]],
        "offers": offs,
        "reviews_summary": {
            "count": int(rows[4] or 0),
            "average": round(r.rating_avg or 0, 1),
            "aspects": {"food": round(float(rows[0] or 0), 1), "packaging": round(float(rows[1] or 0), 1), "restaurant": round(float(rows[2] or 0), 1), "delivery": round(float(rows[3] or 0), 1)},
            "distribution": {str(k): int(dist.get(k, 0)) for k in (5, 4, 3, 2, 1)},
        },
    }


def review_dict(rv: Review) -> dict:
    name = rv.customer.profile.full_name if rv.customer and rv.customer.profile else "Customer"
    parts = name.split()
    short = parts[0] + (f" {parts[-1][0]}." if len(parts) > 1 else "")
    return {
        "id": str(rv.id),
        "author": short,
        "rating": rv.rating_overall,
        "food": rv.rating_food,
        "packaging": rv.rating_packaging,
        "restaurant": rv.rating_restaurant,
        "delivery": rv.rating_delivery,
        "comment": rv.comment,
        "images": [i.url for i in rv.images],
        "response": rv.restaurant_response,
        "responded_at": rv.responded_at.isoformat() if rv.responded_at else None,
        "created_at": rv.created_at.isoformat(),
        "status": rv.status,
    }


@router.get("/restaurants/{ref}/reviews")
def restaurant_reviews(ref: str, pager: Pager = Depends(), db: Session = Depends(get_db)):
    r = find_restaurant(db, ref)
    stmt = select(Review).where(Review.restaurant_id == r.id, Review.status == "published").order_by(Review.created_at.desc())
    total = db.scalar(select(func.count()).select_from(Review).where(Review.restaurant_id == r.id, Review.status == "published")) or 0
    rows = db.scalars(stmt.limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    return page_response([review_dict(x) for x in rows], total, pager.page, pager.size)


# ------------------------------------------------------------------------------------------------ dishes
@router.get("/food")
def list_food(
    q: str | None = Query(None, max_length=200),
    category: str | None = None,
    restaurant_id: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
    diet: str | None = Query(None, pattern="^(veg|non_veg|vegan|egg|jain)$"),
    spicy: bool = False,
    healthy: bool = False,
    craving: str | None = Query(None, pattern="^(spicy|sweet|crispy|healthy|comfort|high_protein|breakfast|late_night)$"),
    min_price: int | None = Query(None, ge=0),
    max_price: int | None = Query(None, ge=0),
    min_rating: float | None = Query(None, ge=0, le=5),
    max_eta: int | None = Query(None, ge=0),
    max_distance: float | None = Query(None, ge=0),
    cuisine: list[str] | None = Query(None),
    offers: bool = False,
    sort: str = "recommended",
    pager: Pager = Depends(),
    user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    ctx = search.build_ctx(db, user, lat, lng)
    pq = nlp.parse_query(q or "")
    nlp.merge_filters(pq, {"diet": diet, "spicy": spicy, "healthy": healthy, "min_price": min_price, "max_price": max_price, "min_rating": min_rating, "max_eta": max_eta, "max_distance": max_distance, "cuisine": cuisine, "offers": offers})
    if craving == "spicy":
        pq.spice_min = 3
    elif craving and craving not in pq.cravings:
        pq.cravings.append(craving)
    rows = search.search_dishes(db, pq, ctx, sort=sort, category=category, restaurant_id=restaurant_id)
    chunk, meta = search.paginate(rows, pager.page, pager.size)
    return {"items": _dish_rows(chunk, ctx, True), **meta, "understood": pq.chips()}


@router.get("/food/{item_id}")
def food_detail(item_id: str, lat: float | None = None, lng: float | None = None, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    item = db.scalar(select(FoodItem).where(FoodItem.id == parse_uuid(item_id, "dish")).options(joinedload(FoodItem.restaurant), joinedload(FoodItem.food_category), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)))
    if not item or item.restaurant.status != "approved":
        raise not_found("This dish isn't available.", "food_not_found")
    ctx = search.build_ctx(db, user, lat, lng)
    same = db.scalars(select(FoodItem).where(FoodItem.restaurant_id == item.restaurant_id, FoodItem.id != item.id, FoodItem.is_available.is_(True)).options(joinedload(FoodItem.restaurant), joinedload(FoodItem.food_category), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)).order_by(FoodItem.order_count.desc()).limit(6)).unique().all()
    similar = db.scalars(select(FoodItem).where(FoodItem.cuisine == item.cuisine, FoodItem.restaurant_id != item.restaurant_id, FoodItem.is_available.is_(True)).options(joinedload(FoodItem.restaurant), joinedload(FoodItem.food_category), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links)).order_by(FoodItem.rating_avg.desc()).limit(6)).unique().all()
    return {
        "item": item_dict(item, lat=ctx.lat, lng=ctx.lng, detail=True, fee_cfg=ctx.fees),
        "restaurant": restaurant_dict(item.restaurant, lat=ctx.lat, lng=ctx.lng, offers=ctx.offer_map, fee_cfg=ctx.fees),
        "more_from_restaurant": [item_dict(i, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in same],
        "similar": [item_dict(i, lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in similar],
    }


class PriceIn(BaseModel):
    variant_id: uuid.UUID | None = None
    addon_ids: list[uuid.UUID] = []
    spice_level: int | None = Field(None, ge=0, le=4)
    quantity: int = Field(1, ge=1, le=25)


@router.post("/food/{item_id}/price")
def food_price(item_id: str, body: PriceIn, db: Session = Depends(get_db)):
    """Server-side truth for the Build-Your-Meal calculator."""
    item = db.scalar(select(FoodItem).where(FoodItem.id == parse_uuid(item_id, "dish")).options(selectinload(FoodItem.variants), selectinload(FoodItem.addon_links), joinedload(FoodItem.restaurant)))
    if not item:
        raise not_found("This dish isn't available.", "food_not_found")
    ln = pricing.build_line(db, item, quantity=body.quantity, variant_id=body.variant_id, addon_ids=body.addon_ids, spice_level=body.spice_level)
    cal = (item.calories or 0) + (ln.variant.calories_delta if ln.variant else 0) + sum((a.calories or 0) for a in ln.addons)
    return {"unit_price": float(ln.unit_price), "total": float(ln.line_total), "calories": cal or None, "prep_time_min": item.prep_time_min + (2 if ln.addons else 0)}


# ------------------------------------------------------------------------------------------------ search
@router.get("/search")
def do_search(
    q: str = Query("", max_length=200),
    type: str = Query("all", pattern="^(all|dishes|restaurants)$"),
    lat: float | None = None,
    lng: float | None = None,
    diet: str | None = Query(None, pattern="^(veg|non_veg|vegan|egg|jain)$"),
    spicy: bool = False,
    healthy: bool = False,
    min_price: int | None = Query(None, ge=0),
    max_price: int | None = Query(None, ge=0),
    min_rating: float | None = Query(None, ge=0, le=5),
    max_eta: int | None = Query(None, ge=0),
    max_distance: float | None = Query(None, ge=0),
    cuisine: list[str] | None = Query(None),
    offers: bool = False,
    sort: str = "recommended",
    pager: Pager = Depends(),
    user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    ctx = search.build_ctx(db, user, lat, lng)
    pq = nlp.parse_query(q)
    nlp.merge_filters(pq, {"diet": diet, "spicy": spicy, "healthy": healthy, "min_price": min_price, "max_price": max_price, "min_rating": min_rating, "max_eta": max_eta, "max_distance": max_distance, "cuisine": cuisine, "offers": offers, "sort": sort if sort != "recommended" else None})
    eff_sort = sort if sort != "recommended" else (pq.sort if pq.sort in search.SORTS else "recommended")
    out: dict = {"query": q, "understood": pq.chips(), "parsed": pq.to_dict()}
    if pq.medical or pq.allergens:
        out["safety_notice"] = ai.MEDICAL_NOTE if pq.medical else None
        out["verify_notice"] = ai.ALLERGY_NOTE
    dish_rows = search.search_dishes(db, pq, ctx, sort=eff_sort)
    if type in ("all", "dishes"):
        chunk, meta = search.paginate(dish_rows, pager.page, pager.size if type == "dishes" else min(pager.size, 12))
        out["dishes"] = {"items": _dish_rows(chunk, ctx, True), **meta}
    if type in ("all", "restaurants"):
        matches: dict[str, list[str]] = {}
        for row in dish_rows:
            matches.setdefault(str(row["item"].restaurant_id), []).append(row["item"].name)
        rrows = search.search_restaurants(db, pq, ctx, sort=eff_sort, dish_matches=matches)
        chunk, meta = search.paginate(rrows, pager.page, pager.size if type == "restaurants" else min(pager.size, 8))
        items = []
        for r in chunk:
            d = restaurant_dict(r["restaurant"], lat=ctx.lat, lng=ctx.lng, offers=ctx.offer_map, fee_cfg=ctx.fees)
            d["matched_dishes"] = r["matched"][:3]
            items.append(d)
        out["restaurants"] = {"items": items, **meta}
    if user and q.strip() and pager.page == 1 and type == "all":
        db.add(SearchHistory(user_id=user.id, query=q.strip()[:300], parsed=pq.to_dict(), result_count=len(dish_rows)))
        db.commit()
    return out


@router.get("/search/suggest")
def suggest(q: str = Query("", max_length=100), lat: float | None = None, lng: float | None = None, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    ctx = search.build_ctx(db, user, lat, lng)
    items = search.suggest(db, q, ctx)
    return {"items": items}


@router.get("/search/history")
def search_history(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(SearchHistory.query, func.max(SearchHistory.created_at)).where(SearchHistory.user_id == user.id).group_by(SearchHistory.query).order_by(func.max(SearchHistory.created_at).desc()).limit(8)).all()
    return {"items": [r[0] for r in rows]}


@router.delete("/search/history")
def clear_search_history(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from sqlalchemy import delete

    db.execute(delete(SearchHistory).where(SearchHistory.user_id == user.id))
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------------------------------ budget / AI / recommendations
class BudgetIn(BaseModel):
    budget: int = Field(ge=50, le=20000)
    people: int = Field(1, ge=1, le=20)
    diet: str | None = Field(None, pattern="^(veg|non_veg|vegan|egg)$")
    spicy: bool = False
    cuisine: list[ShortText] = []
    craving: str | None = Field(None, pattern="^(sweet|crispy|healthy|comfort|high_protein|breakfast|late_night)$")
    query: ShortText | None = None
    lat: float | None = None
    lng: float | None = None


@router.post("/budget/suggest")
def budget_suggest(body: BudgetIn, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    ctx = search.build_ctx(db, user, body.lat, body.lng)
    pq = nlp.parse_query(body.query or "")
    pq.budget_max, pq.people = body.budget, body.people
    if body.diet:
        pq.diet = body.diet
    if body.spicy:
        pq.spice_min = 3
    pq.cuisines += [c for c in body.cuisine if c not in pq.cuisines]
    if body.craving and body.craving not in pq.cravings:
        pq.cravings.append(body.craving)
    res = meal_planner.plan(db, pq, ctx, user=user, top_n=4)
    res["message"] = f"Every price below is the TOTAL PAYABLE — food + delivery + taxes − discounts — so it really fits ₹{body.budget}."
    return res


class ChatIn(BaseModel):
    message: ShortText = Field(min_length=1, max_length=400)
    context: dict | None = None
    lat: float | None = None
    lng: float | None = None


@router.post("/ai/chat")
def ai_chat(body: ChatIn, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    out = ai.chat(db, user, body.message, lat=body.lat, lng=body.lng, context=body.context)
    db.commit()
    return out


@router.get("/ai/suggestions")
def ai_suggestions(user: User | None = Depends(get_optional_user)):
    return {"items": ai.prompt_suggestions(user), "engine": "gemini" if settings.gemini_api_key else "chaska-rules"}


@router.post("/ai/transcribe")
async def ai_transcribe(file: UploadFile = File(...), user: User | None = Depends(get_optional_user)):
    """Voice architecture: browsers use the Web Speech API; this endpoint lets any client send audio to Gemini instead."""
    data = await file.read()
    if len(data) > 2 * 1024 * 1024:
        raise bad_request("file_too_large", "Voice clips must be under 2 MB.")
    mime = (file.content_type or "").split(";")[0]
    if mime not in ("audio/webm", "audio/ogg", "audio/wav", "audio/mp4", "audio/mpeg", "audio/x-wav"):
        raise bad_request("invalid_file_type", "Unsupported audio format.")
    text = ai.get_llm().transcribe(data, mime)
    return {"text": text[:400]}


@router.get("/recommendations")
def get_recommendations(lat: float | None = None, lng: float | None = None, limit: int = Query(12, ge=1, le=30), user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    ctx = search.build_ctx(db, user, lat, lng)
    rows = recommendations.recommend(db, user, ctx.lat, ctx.lng, limit=limit, persist=bool(user and user.role_name == "customer"))
    db.commit()
    return {"items": [{**item_dict(r["item"], lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees), "reason": r["reasons"][0], "reasons": r["reasons"]} for r in rows], "personalized": bool(user and ctx.personalize)}


# ------------------------------------------------------------------------------------------------ offers & coupons
@router.get("/offers")
def offers_list(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    rnames = {r.id: r for r in db.scalars(select(Restaurant).where(Restaurant.status == "approved"))}
    now = utcnow()
    cps = db.scalars(select(Coupon).where(Coupon.is_active.is_(True), Coupon.is_public.is_(True), Coupon.assigned_user_id.is_(None))).all()
    cps = [c for c in cps if (not c.expires_at or c.expires_at >= now) and (not c.starts_at or c.starts_at <= now) and (c.usage_limit is None or c.used_count < c.usage_limit)]
    mine = []
    if user:
        mine = [c for c in db.scalars(select(Coupon).where(Coupon.assigned_user_id == user.id, Coupon.is_active.is_(True))) if (not c.expires_at or c.expires_at >= now) and c.used_count == 0]
    return {"offers": [_offer_card(o, rnames) for o in catalog.active_offers(db)], "coupons": [coupon_card(c, rnames) for c in cps], "my_coupons": [coupon_card(c, rnames) for c in mine]}


def coupon_card(c: Coupon, rnames: dict) -> dict:
    r = rnames.get(c.restaurant_id)
    terms = []
    if c.min_order:
        terms.append(f"Minimum order ₹{int(c.min_order)}")
    if c.max_discount:
        terms.append(f"Maximum discount ₹{int(c.max_discount)}")
    if c.first_order_only:
        terms.append("First order only")
    if c.per_user_limit:
        terms.append(f"Up to {c.per_user_limit} use(s) per customer")
    if r:
        terms.append(f"Valid at {r.name} only")
    if c.expires_at:
        terms.append(f"Valid till {c.expires_at.astimezone(catalog.IST).strftime('%d %b %Y')}")
    return {"id": str(c.id), "code": c.code, "title": c.title, "description": c.description, "kind": c.kind, "value": float(c.value), "min_order": float(c.min_order), "max_discount": float(c.max_discount) if c.max_discount else None, "terms": terms, "restaurant": {"id": str(r.id), "name": r.name} if r else None, "expires_at": c.expires_at.isoformat() if c.expires_at else None}


class CouponCheckIn(BaseModel):
    code: ShortText = Field(min_length=2, max_length=40)
    restaurant_id: uuid.UUID | None = None
    subtotal: float | None = Field(None, ge=0)


@router.post("/coupons/validate")
def validate_coupon(body: CouponCheckIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from decimal import Decimal

    r = db.get(Restaurant, body.restaurant_id) if body.restaurant_id else None
    sub = Decimal(str(body.subtotal or 0))
    if not r or body.subtotal is None:
        cart = db.scalar(select(Cart).where(Cart.user_id == user.id))
        if cart and cart.restaurant_id:
            r = r or db.get(Restaurant, cart.restaurant_id)
            if body.subtotal is None:
                sub = sum((pricing.build_line(db, ci.food_item, quantity=ci.quantity, variant_id=ci.variant_id, addon_ids=ci.addon_ids or [], spice_level=ci.spice_level, check_stock=False).line_total for ci in cart.items), Decimal("0"))
    res = coupons.evaluate(db, body.code, user, r, sub, Decimal("0"))
    return res.to_dict()


# ------------------------------------------------------------------------------------------------ maps
@router.get("/maps/autocomplete")
def maps_autocomplete(q: str = Query("", max_length=100)):
    return {"items": [p.to_dict() for p in get_maps().autocomplete(q)]}


@router.get("/maps/reverse")
def maps_reverse(lat: float = Query(..., ge=-90, le=90), lng: float = Query(..., ge=-180, le=180)):
    return get_maps().reverse(lat, lng).to_dict()


@router.get("/maps/route")
def maps_route(from_lat: float, from_lng: float, to_lat: float, to_lng: float):
    return get_maps().route((from_lat, from_lng), (to_lat, to_lng))
