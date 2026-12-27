"""Catalog helpers: availability, ETA, serializers (public serializers never leak compliance/bank data)."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.models import FoodItem, Offer, Restaurant, Review
from app.services import platform
from app.services.maps import road_km

IST = ZoneInfo("Asia/Kolkata")


def ist_now(now: datetime | None = None) -> datetime:
    return (now or utcnow()).astimezone(IST)


def _hm(s: str) -> int:
    h, m = s.split(":")
    return int(h) * 60 + int(m)


def within_hours(opens: str, closes: str, at: datetime | None = None) -> bool:
    t = ist_now(at)
    cur = t.hour * 60 + t.minute
    o, c = _hm(opens), _hm(closes)
    if c == 0:
        c = 24 * 60
    if o == c:
        return True
    return o <= cur < c if o < c else (cur >= o or cur < c)


def is_open(r: Restaurant, at: datetime | None = None) -> bool:
    return r.status == "approved" and not r.is_paused and within_hours(r.opens_at, r.closes_at, at)


def open_label(r: Restaurant, at: datetime | None = None) -> str:
    if r.status != "approved":
        return "Not accepting orders"
    if r.is_paused:
        return r.pause_reason or "Temporarily paused"
    if within_hours(r.opens_at, r.closes_at, at):
        return f"Open · till {r.closes_at}"
    return f"Closed · opens {r.opens_at}"


def is_new(r: Restaurant) -> bool:
    return (utcnow() - r.created_at) < timedelta(days=60)


def eta_minutes(r: Restaurant, distance_km: float, prep: int | None = None, avg_speed: float = 18.0) -> int:
    prep = prep if prep is not None else r.prep_time_min
    travel = distance_km / max(avg_speed, 5) * 60
    return int(round(prep + 6 + travel + 3))


def delivery_fee(db_or_cfg, distance_km: float, subtotal: Decimal | None = None) -> Decimal:
    cfg = db_or_cfg if isinstance(db_or_cfg, dict) else platform.get_group(db_or_cfg, "fees")
    fee = Decimal(str(cfg["base_delivery_fee"])) + max(Decimal("0"), Decimal(str(distance_km)) - Decimal(str(cfg["free_km"]))) * Decimal(str(cfg["per_km_fee"]))
    fee = fee.quantize(Decimal("1"))
    if subtotal is not None and subtotal >= Decimal(str(cfg["free_delivery_above"])):
        return Decimal("0")
    return fee


def active_offers(db: Session, now: datetime | None = None) -> list[Offer]:
    now = now or utcnow()
    rows = db.scalars(select(Offer).where(Offer.is_active.is_(True))).all()
    return [o for o in rows if (not o.starts_at or o.starts_at <= now) and (not o.expires_at or o.expires_at >= now)]


def offer_headline(o: Offer) -> str:
    v = int(o.value) if o.value == int(o.value) else float(o.value)
    if o.kind == "flat":
        return f"₹{v} off" + (f" above ₹{int(o.min_order)}" if o.min_order else "")
    if o.kind in ("percent", "time_based"):
        cap = f" up to ₹{int(o.max_discount)}" if o.max_discount else ""
        return f"{v}% off{cap}"
    if o.kind == "free_delivery":
        return "Free delivery" + (f" above ₹{int(o.min_order)}" if o.min_order else "")
    if o.kind == "bogo":
        return f"Buy {o.buy_qty} get {o.get_qty} free"
    if o.kind == "combo":
        return f"Combo at ₹{v}"
    return o.title


def offer_map(db: Session) -> dict[uuid.UUID | None, list[Offer]]:
    out: dict[uuid.UUID | None, list[Offer]] = {}
    for o in active_offers(db):
        out.setdefault(o.restaurant_id, []).append(o)
    return out


def restaurant_dict(r: Restaurant, *, lat: float | None = None, lng: float | None = None, offers: dict | None = None, fee_cfg: dict | None = None, detail: bool = False) -> dict:
    dist = road_km(lat, lng, r.lat, r.lng) if lat is not None and lng is not None else None
    d = {
        "id": str(r.id),
        "slug": r.slug,
        "name": r.name,
        "description": r.description,
        "cuisines": r.cuisines or [],
        "tags": r.tags or [],
        "cover_image": r.cover_image,
        "logo_url": r.logo_url,
        "emoji": r.emoji,
        "brand_hue": r.brand_hue,
        "area": r.area,
        "city": r.city,
        "lat": r.lat,
        "lng": r.lng,
        "price_for_two": r.price_for_two,
        "is_veg_only": r.is_veg_only,
        "is_local": r.is_local,
        "is_new": is_new(r),
        "is_open": is_open(r),
        "status_label": open_label(r),
        "opens_at": r.opens_at,
        "closes_at": r.closes_at,
        "prep_time_min": r.prep_time_min,
        "min_order": float(r.min_order),
        "rating": round(r.rating_avg or 0, 1),
        "rating_count": r.rating_count,
        "distance_km": round(dist, 1) if dist is not None else None,
        "eta_min": eta_minutes(r, dist if dist is not None else 3.0),
        "delivery_fee": float(delivery_fee(fee_cfg, dist)) if (fee_cfg and dist is not None) else None,
        "delivery_radius_km": r.delivery_radius_km,
        "in_range": (dist is None) or dist <= r.delivery_radius_km,
    }
    if offers is not None:
        offs = (offers.get(r.id) or []) + (offers.get(None) or [])
        d["offers"] = [{"id": str(o.id), "title": o.title, "headline": offer_headline(o)} for o in offs[:3]]
        d["offer_text"] = offer_headline(offs[0]) if offs else None
    if detail:
        d.update({"address_line": r.address_line, "pincode": r.pincode, "phone": r.phone, "auto_accept": r.auto_accept, "packaging_charge": float(r.packaging_charge), "reliability": round(r.reliability_score, 2), "created_at": r.created_at.isoformat()})
    return d


def is_veg(item: FoodItem) -> bool:
    return item.diet in ("veg", "vegan")


def item_dict(item: FoodItem, *, restaurant: Restaurant | None = None, lat: float | None = None, lng: float | None = None, detail: bool = False, fee_cfg: dict | None = None) -> dict:
    r = restaurant or item.restaurant
    dist = road_km(lat, lng, r.lat, r.lng) if lat is not None and lng is not None else None
    d = {
        "id": str(item.id),
        "restaurant_id": str(item.restaurant_id),
        "restaurant": {
            "id": str(r.id),
            "slug": r.slug,
            "name": r.name,
            "emoji": r.emoji,
            "brand_hue": r.brand_hue,
            "area": r.area,
            "is_open": is_open(r),
            "rating": round(r.rating_avg or 0, 1),
            "distance_km": round(dist, 1) if dist is not None else None,
            "eta_min": eta_minutes(r, dist if dist is not None else 3.0, prep=item.prep_time_min),
            "delivery_fee": float(delivery_fee(fee_cfg, dist)) if (fee_cfg and dist is not None) else None,
        },
        "name": item.name,
        "description": item.description,
        "image_url": item.image_url,
        "emoji": item.emoji,
        "brand_hue": r.brand_hue,
        "price": float(item.price),
        "mrp": float(item.mrp) if item.mrp else None,
        "diet": item.diet,
        "is_veg": is_veg(item),
        "jain_available": item.jain_available,
        "spice_level": item.spice_level,
        "spice_customizable": item.spice_customizable,
        "cuisine": item.cuisine,
        "tags": item.tags or [],
        "allergens": item.allergens or [],
        "serves": item.serves,
        "calories": item.calories,
        "prep_time_min": item.prep_time_min,
        "is_available": item.is_available and (item.stock_qty is None or item.stock_qty > 0),
        "is_bestseller": item.is_bestseller,
        "is_recommended": item.is_recommended,
        "rating": round(item.rating_avg or 0, 1),
        "order_count": item.order_count,
        "customizable": item.spice_customizable or bool(item.variants) or bool(item.addon_links),
        "category": {"slug": item.food_category.slug, "name": item.food_category.name, "emoji": item.food_category.emoji} if item.food_category else None,
        "section_id": str(item.section_id) if item.section_id else None,
    }
    if detail:
        d["nutrition"] = {"calories": item.calories, "protein_g": item.protein_g, "carbs_g": item.carbs_g, "fat_g": item.fat_g}
        d["variants"] = [{"id": str(v.id), "name": v.name, "price_delta": float(v.price_delta), "calories_delta": v.calories_delta, "is_default": v.is_default} for v in item.variants]
        groups: dict[str, dict] = {}
        for link in item.addon_links:
            a = link.addon
            if not a.is_available:
                continue
            g = groups.setdefault(link.group_name, {"name": link.group_name, "max_select": link.max_select, "required": link.is_required, "options": []})
            g["options"].append({"id": str(a.id), "name": a.name, "price": float(a.price), "is_veg": a.is_veg, "calories": a.calories})
        d["addon_groups"] = list(groups.values())
        d["stock_qty"] = item.stock_qty
        d["disclaimer"] = "Ingredients and allergens are declared by the restaurant and may be incomplete. Always verify ingredients with the restaurant."
    return d


def recompute_restaurant_rating(db: Session, restaurant_id: uuid.UUID) -> None:
    from app.models import Review

    avg, cnt = db.execute(select(func.avg(Review.rating_overall), func.count()).where(Review.restaurant_id == restaurant_id, Review.status == "published")).one()
    r = db.get(Restaurant, restaurant_id)
    if r:
        r.rating_avg = float(avg or 0)
        r.rating_count = int(cnt or 0)
