"""Analytics for restaurants and the admin dashboard (date-range aware)."""
from __future__ import annotations

import uuid
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.models import DeliveryAssignment, DeliveryPartner, Order, OrderItem, Payment, Refund, Restaurant, Review, User
from app.services.catalog import IST

DONE = ("delivered",)


def resolve_range(range_: str | None, start: str | None, end: str | None) -> tuple[datetime, datetime, int]:
    """Return (start_utc, end_utc, days). Ranges are aligned to IST calendar days."""
    now_ist = utcnow().astimezone(IST)
    today0 = now_ist.replace(hour=0, minute=0, second=0, microsecond=0)
    if range_ == "custom" and start and end:
        s = datetime.fromisoformat(start).replace(tzinfo=IST)
        e = datetime.fromisoformat(end).replace(tzinfo=IST) + timedelta(days=1)
    else:
        days = {"today": 1, "7d": 7, "30d": 30, "90d": 90}.get(range_ or "7d", 7)
        s, e = today0 - timedelta(days=days - 1), today0 + timedelta(days=1)
    if e <= s:
        e = s + timedelta(days=1)
    days = max(1, (e - s).days)
    return s.astimezone(timezone.utc), e.astimezone(timezone.utc), min(days, 366)


def _day_keys(s: datetime, days: int) -> list[str]:
    s_ist = s.astimezone(IST)
    return [(s_ist + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days)]


def _ist_day(dt: datetime) -> str:
    return dt.astimezone(IST).strftime("%Y-%m-%d")


def _orders(db: Session, s: datetime, e: datetime, restaurant_id: uuid.UUID | None = None) -> list[Order]:
    stmt = select(Order).where(Order.placed_at >= s, Order.placed_at < e, Order.status.notin_(("pending_payment",)))
    if restaurant_id:
        stmt = stmt.where(Order.restaurant_id == restaurant_id)
    return list(db.scalars(stmt))


def restaurant_analytics(db: Session, restaurant_id: uuid.UUID, range_: str | None, start: str | None = None, end: str | None = None) -> dict:
    s, e, days = resolve_range(range_, start, end)
    orders = _orders(db, s, e, restaurant_id)
    done = [o for o in orders if o.status == "delivered"]
    cancelled = [o for o in orders if o.status in ("cancelled", "rejected")]
    keys = _day_keys(s, days)
    rev, cnt = defaultdict(float), defaultdict(int)
    for o in done:
        d = _ist_day(o.placed_at)
        rev[d] += float(o.restaurant_payout)
        cnt[d] += 1
    hours = Counter(o.placed_at.astimezone(IST).hour for o in orders if o.status != "cancelled")
    ids = [o.id for o in done]
    top = []
    if ids:
        rows = db.execute(select(OrderItem.name, func.sum(OrderItem.quantity), func.sum(OrderItem.line_total)).where(OrderItem.order_id.in_(ids)).group_by(OrderItem.name).order_by(func.sum(OrderItem.quantity).desc()).limit(8)).all()
        top = [{"name": n, "quantity": int(q), "revenue": float(r)} for n, q, r in rows]
    # retention: customers with >1 order in range or an order before range
    cust_orders = Counter(o.customer_id for o in done)
    repeat = sum(1 for c, n in cust_orders.items() if n > 1)
    prior_customers = set()
    if cust_orders:
        prior_customers = set(db.scalars(select(Order.customer_id).where(Order.restaurant_id == restaurant_id, Order.placed_at < s, Order.status == "delivered", Order.customer_id.in_(list(cust_orders))).distinct()))
    returning = len({c for c in cust_orders if cust_orders[c] > 1 or c in prior_customers})
    revenue = sum(float(o.restaurant_payout) for o in done)
    gross = sum(float(o.subtotal) - float(o.offer_discount) for o in done)
    prep = [((o.ready_at - o.accepted_at).total_seconds() / 60) for o in done if o.ready_at and o.accepted_at]
    avg_rating = db.scalar(select(func.avg(Review.rating_overall)).where(Review.restaurant_id == restaurant_id, Review.created_at >= s, Review.created_at < e, Review.status == "published"))
    return {
        "range": {"start": s.isoformat(), "end": e.isoformat(), "days": days},
        "kpis": {
            "orders": len(orders),
            "completed": len(done),
            "cancelled": len(cancelled),
            "revenue": round(revenue, 2),
            "gross_sales": round(gross, 2),
            "average_order_value": round(gross / len(done), 2) if done else 0,
            "cancellation_rate": round(len(cancelled) / len(orders) * 100, 1) if orders else 0,
            "avg_prep_time_min": round(sum(prep) / len(prep), 1) if prep else 0,
            "rating": round(float(avg_rating or 0), 2),
            "unique_customers": len(cust_orders),
            "retention_rate": round(returning / len(cust_orders) * 100, 1) if cust_orders else 0,
            "repeat_customers": repeat,
        },
        "revenue_by_day": [{"date": k, "value": round(rev.get(k, 0), 2)} for k in keys],
        "orders_by_day": [{"date": k, "value": cnt.get(k, 0)} for k in keys],
        "aov_by_day": [{"date": k, "value": round(sum(float(o.subtotal) for o in done if _ist_day(o.placed_at) == k) / cnt[k], 2) if cnt.get(k) else 0} for k in keys],
        "top_dishes": top,
        "peak_hours": [{"hour": h, "orders": hours.get(h, 0)} for h in range(24)],
    }


def admin_analytics(db: Session, range_: str | None, start: str | None = None, end: str | None = None) -> dict:
    s, e, days = resolve_range(range_, start, end)
    orders = _orders(db, s, e)
    done = [o for o in orders if o.status == "delivered"]
    cancelled = [o for o in orders if o.status in ("cancelled", "rejected")]
    keys = _day_keys(s, days)
    gmv, cnt, comm, newc = defaultdict(float), defaultdict(int), defaultdict(float), defaultdict(int)
    for o in done:
        d = _ist_day(o.placed_at)
        gmv[d] += float(o.total)
        cnt[d] += 1
        comm[d] += float(o.commission_amount)
    total_gmv = sum(float(o.total) for o in done)
    commission = sum(float(o.commission_amount) for o in done)
    platform_fees = sum(float(o.platform_fee) for o in done)
    discounts = sum(float(o.coupon_discount) + float(o.foodcoins_discount) for o in done)
    partner_pay = float(db.scalar(select(func.coalesce(func.sum(DeliveryAssignment.earning + DeliveryAssignment.bonus + DeliveryAssignment.incentive), 0)).where(DeliveryAssignment.status == "delivered", DeliveryAssignment.delivered_at >= s, DeliveryAssignment.delivered_at < e)) or 0)
    delivery_fees = sum(float(o.delivery_fee) for o in done)
    net = commission + platform_fees + delivery_fees - partner_pay - discounts
    # customers
    cust = Counter(o.customer_id for o in done)
    first_seen = {}
    if cust:
        for cid, first in db.execute(select(Order.customer_id, func.min(Order.placed_at)).where(Order.status == "delivered", Order.customer_id.in_(list(cust))).group_by(Order.customer_id)):
            first_seen[cid] = first
    new_customers = [c for c, f in first_seen.items() if s <= f < e]
    for c in new_customers:
        newc[_ist_day(first_seen[c])] += 1
    repeat_pct = round(sum(1 for c, n in cust.items() if n > 1 or (first_seen.get(c) and first_seen[c] < s)) / len(cust) * 100, 1) if cust else 0
    # restaurants
    by_rest: dict[uuid.UUID, dict] = defaultdict(lambda: {"orders": 0, "gmv": 0.0, "cancelled": 0})
    for o in orders:
        if o.status == "delivered":
            by_rest[o.restaurant_id]["orders"] += 1
            by_rest[o.restaurant_id]["gmv"] += float(o.total)
        elif o.status in ("cancelled", "rejected"):
            by_rest[o.restaurant_id]["cancelled"] += 1
    names = {r.id: r for r in db.scalars(select(Restaurant).where(Restaurant.id.in_(list(by_rest) or [uuid.uuid4()])))}
    top_rest = sorted(
        [{"id": str(k), "name": names[k].name if k in names else "—", "orders": v["orders"], "gmv": round(v["gmv"], 2), "cancelled": v["cancelled"], "rating": round(names[k].rating_avg or 0, 1) if k in names else 0} for k, v in by_rest.items()],
        key=lambda x: -x["gmv"],
    )[:8]
    # delivery performance
    dur = [((o.delivered_at - o.placed_at).total_seconds() / 60) for o in done if o.delivered_at and o.placed_at]
    on_time = [1 for o in done if o.delivered_at and o.eta_at and o.delivered_at <= o.eta_at + timedelta(minutes=5)]
    return {
        "range": {"start": s.isoformat(), "end": e.isoformat(), "days": days},
        "kpis": {
            "gmv": round(total_gmv, 2),
            "net_revenue": round(net, 2),
            "commission": round(commission, 2),
            "platform_fees": round(platform_fees, 2),
            "orders": len(orders),
            "completed": len(done),
            "cancelled": len(cancelled),
            "aov": round(total_gmv / len(done), 2) if done else 0,
            "new_customers": len(new_customers),
            "repeat_customer_pct": repeat_pct,
            "avg_delivery_min": round(sum(dur) / len(dur), 1) if dur else 0,
            "on_time_pct": round(len(on_time) / len(done) * 100, 1) if done else 0,
            "cancellation_rate": round(len(cancelled) / len(orders) * 100, 1) if orders else 0,
        },
        "gmv_by_day": [{"date": k, "value": round(gmv.get(k, 0), 2)} for k in keys],
        "orders_by_day": [{"date": k, "value": cnt.get(k, 0)} for k in keys],
        "commission_by_day": [{"date": k, "value": round(comm.get(k, 0), 2)} for k in keys],
        "new_customers_by_day": [{"date": k, "value": newc.get(k, 0)} for k in keys],
        "top_restaurants": top_rest,
        "revenue_breakdown": [
            {"label": "Commission", "value": round(commission, 2)},
            {"label": "Platform fees", "value": round(platform_fees, 2)},
            {"label": "Delivery margin", "value": round(delivery_fees - partner_pay, 2)},
        ],
    }
