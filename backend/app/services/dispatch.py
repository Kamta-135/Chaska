"""Delivery dispatch, partner workflow, earnings and live tracking."""
from __future__ import annotations

import uuid
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import bad_request, conflict, forbidden
from app.core.realtime import publish_after_commit
from app.db.base import utcnow
from app.models import DeliveryAssignment, DeliveryLocation, DeliveryPartner, Order
from app.services import orders as order_svc
from app.services import platform
from app.services.catalog import ist_now
from app.services.maps import get_maps, haversine_km, lerp_point, road_km
from app.services.notifications import notify
from app.services.pricing import q2

ACTIVE_ASSIGN = ("accepted", "at_restaurant", "picked_up", "at_customer")
ZERO = Decimal("0")


def partner_busy(db: Session, partner_id: uuid.UUID) -> bool:
    return db.scalar(select(func.count()).select_from(DeliveryAssignment).where(DeliveryAssignment.partner_id == partner_id, DeliveryAssignment.status.in_(ACTIVE_ASSIGN))) > 0


def _peak_hour(order: Order) -> bool:
    h = ist_now(order.placed_at or order.created_at).hour
    return 12 <= h < 14 or 19 <= h < 22


def compute_earning(db: Session, pickup_km: float, drop_km: float, order: Order) -> tuple[Decimal, Decimal]:
    cfg = platform.get_group(db, "delivery")
    base = Decimal(str(cfg["base_pay"])) + Decimal(str(cfg["per_km_pay"])) * Decimal(str(round(pickup_km + drop_km, 2)))
    base = max(Decimal(str(cfg["min_pay"])), base)
    peak = Decimal(str(cfg["peak_bonus"])) if _peak_hour(order) else ZERO
    return q2(base), q2(peak)


def expire_offers(db: Session) -> None:
    now = utcnow()
    expired = db.scalars(select(DeliveryAssignment).where(DeliveryAssignment.status == "offered", DeliveryAssignment.expires_at < now)).all()
    for a in expired:
        a.status = "expired"
    if expired:
        db.flush()
        for a in expired:
            o = db.get(Order, a.order_id)
            if o and o.status in ("accepted", "preparing", "ready") and not o.partner_id:
                offer_to_partners(db, o)


def offer_to_partners(db: Session, order: Order) -> DeliveryAssignment | None:
    """Offer the order to the nearest free, online partner that hasn't already seen it."""
    if order.partner_id or order.status not in ("accepted", "preparing", "ready"):
        return None
    if db.scalar(select(DeliveryAssignment.id).where(DeliveryAssignment.order_id == order.id, DeliveryAssignment.status.in_(("offered",) + ACTIVE_ASSIGN))):
        return None
    seen = set(db.scalars(select(DeliveryAssignment.partner_id).where(DeliveryAssignment.order_id == order.id)))
    r = order.restaurant
    candidates = []
    for p in db.scalars(select(DeliveryPartner).where(DeliveryPartner.is_online.is_(True), DeliveryPartner.status == "approved")):
        if p.id in seen or partner_busy(db, p.id):
            continue
        if db.scalar(select(DeliveryAssignment.id).where(DeliveryAssignment.partner_id == p.id, DeliveryAssignment.status == "offered", DeliveryAssignment.expires_at > utcnow())):
            continue
        plat, plng = (p.current_lat, p.current_lng) if p.current_lat is not None else (r.lat, r.lng)
        d = road_km(plat, plng, r.lat, r.lng)
        if d <= 12:
            candidates.append((d, p))
    if not candidates:
        order.eta_reason = order.eta_reason or "Finding a delivery partner"
        return None
    candidates.sort(key=lambda t: t[0])
    pickup_km, partner = candidates[0]
    earning, peak = compute_earning(db, pickup_km, order.distance_km, order)
    cfg = platform.get_group(db, "delivery")
    a = DeliveryAssignment(
        order_id=order.id,
        partner_id=partner.id,
        status="offered",
        pickup_distance_km=round(pickup_km, 1),
        drop_distance_km=round(order.distance_km, 1),
        earning=earning,
        bonus=peak,
        tip=order.tip,
        expires_at=utcnow() + timedelta(seconds=int(cfg["offer_timeout_sec"])),
    )
    db.add(a)
    db.flush()
    notify(db, partner.user_id, "delivery_request", "New delivery request", f"{r.name} · {a.pickup_distance_km} km pickup · ₹{earning + peak} est.", {"assignment_id": str(a.id), "order_id": str(order.id)}, external=False)
    publish_after_commit(db, f"partner:{partner.id}", {"type": "delivery_request", "assignment_id": str(a.id)})
    return a


def dispatch_pending(db: Session) -> int:
    """Try to place any accepted orders that have no partner yet (called when a partner goes online)."""
    expire_offers(db)
    n = 0
    for o in db.scalars(select(Order).where(Order.status.in_(("accepted", "preparing", "ready")), Order.partner_id.is_(None))):
        if offer_to_partners(db, o):
            n += 1
    return n


def cancel_assignments(db: Session, order: Order) -> None:
    for a in db.scalars(select(DeliveryAssignment).where(DeliveryAssignment.order_id == order.id, DeliveryAssignment.status.in_(("offered",) + ACTIVE_ASSIGN))):
        a.status = "cancelled"
        p = db.get(DeliveryPartner, a.partner_id)
        if p:
            notify(db, p.user_id, "delivery_cancelled", "Delivery cancelled", f"Order {order.order_number} was cancelled.", {"order_id": str(order.id)}, external=False)
            publish_after_commit(db, f"partner:{p.id}", {"type": "delivery_cancelled", "assignment_id": str(a.id)})


def _own(a: DeliveryAssignment, partner: DeliveryPartner) -> None:
    if a.partner_id != partner.id:
        raise forbidden("This delivery isn't assigned to you.", "not_your_delivery")


def accept(db: Session, a: DeliveryAssignment, partner: DeliveryPartner) -> DeliveryAssignment:
    _own(a, partner)
    order = a.order
    if a.status != "offered":
        raise conflict("request_closed", "This request is no longer available.")
    if a.expires_at and a.expires_at < utcnow():
        a.status = "expired"
        offer_to_partners(db, order)
        raise conflict("request_expired", "This request has expired.")
    if order.status not in ("accepted", "preparing", "ready") or order.partner_id:
        a.status = "cancelled"
        raise conflict("request_closed", "This order was assigned elsewhere or cancelled.")
    if partner_busy(db, partner.id):
        raise conflict("already_delivering", "Finish your current delivery first.")
    a.status = "accepted"
    a.accepted_at = utcnow()
    order.partner_id = partner.id
    order.eta_reason = None if (order.eta_reason or "").startswith("Finding") else order.eta_reason
    plat, plng = (partner.current_lat, partner.current_lng) if partner.current_lat is not None else (order.restaurant.lat, order.restaurant.lng)
    db.add(DeliveryLocation(partner_id=partner.id, order_id=order.id, lat=plat, lng=plng))
    for other in db.scalars(select(DeliveryAssignment).where(DeliveryAssignment.order_id == order.id, DeliveryAssignment.id != a.id, DeliveryAssignment.status == "offered")):
        other.status = "cancelled"
    db.flush()
    name = partner.user.profile.full_name.split()[0] if partner.user.profile else "Your partner"
    notify(db, order.customer_id, "order_update", "Delivery partner assigned", f"{name} will pick up your order.", {"order_id": str(order.id)}, external=False)
    order_svc.publish_order(db, order)
    return a


def reject(db: Session, a: DeliveryAssignment, partner: DeliveryPartner, reason: str | None) -> None:
    _own(a, partner)
    if a.status != "offered":
        raise conflict("request_closed", "This request is no longer available.")
    a.status = "rejected"
    a.reject_reason = reason
    db.flush()
    offer_to_partners(db, a.order)


def _daily_delivered(db: Session, partner_id: uuid.UUID) -> int:
    start = ist_now().replace(hour=0, minute=0, second=0, microsecond=0)
    return db.scalar(select(func.count()).select_from(DeliveryAssignment).where(DeliveryAssignment.partner_id == partner_id, DeliveryAssignment.status == "delivered", DeliveryAssignment.delivered_at >= start)) or 0


def advance(db: Session, a: DeliveryAssignment, partner: DeliveryPartner, step: str, otp: str | None = None) -> DeliveryAssignment:
    _own(a, partner)
    order = a.order
    actor = order_svc.Actor("delivery", partner.user_id)
    now = utcnow()
    if order.status in ("cancelled", "rejected"):
        raise conflict("order_cancelled", "This order was cancelled.")
    if step == "arrived_restaurant":
        if a.status != "accepted":
            raise conflict("invalid_step", "You can only mark arrival after accepting the request.")
        a.status, a.arrived_restaurant_at = "at_restaurant", now
        notify(db, order.customer_id, "order_update", "Partner reached the restaurant", "Waiting for your food to be handed over.", {"order_id": str(order.id)}, external=False)
    elif step == "picked_up":
        if a.status not in ("accepted", "at_restaurant"):
            raise conflict("invalid_step", "Reach the restaurant first.")
        if order.status != "ready":
            raise conflict("order_not_ready", "The order isn't ready yet. Please wait for the restaurant to mark it ready.")
        a.status, a.picked_up_at = "picked_up", now
        if not a.arrived_restaurant_at:
            a.arrived_restaurant_at = now
        order_svc.transition(db, order, "picked_up", actor, note="Picked up by delivery partner")
    elif step == "arrived_customer":
        if a.status != "picked_up":
            raise conflict("invalid_step", "Pick up the order first.")
        a.status, a.arrived_customer_at = "at_customer", now
        if order.status == "picked_up":
            order_svc.transition(db, order, "near_you", actor, note="Partner arrived at your location")
    elif step == "delivered":
        if a.status not in ("picked_up", "at_customer"):
            raise conflict("invalid_step", "You can only complete a delivery after pickup.")
        if order.otp_attempts >= 5:
            raise conflict("otp_locked", "Too many wrong OTP attempts. Contact support to complete this delivery.")
        if not otp or otp.strip() != (order.delivery_otp or ""):
            order.otp_attempts += 1
            db.flush()
            raise bad_request("invalid_otp", "That OTP doesn't match. Ask the customer to check their Chaska app.", {"attempts_left": max(0, 5 - order.otp_attempts)})
        a.status, a.delivered_at = "delivered", now
        if not a.arrived_customer_at:
            a.arrived_customer_at = now
        a.tip = order.tip
        cfg = platform.get_group(db, "delivery")
        delivered_today = _daily_delivered(db, partner.id) + 1
        if delivered_today == int(cfg["daily_incentive_target"]):
            a.incentive = q2(Decimal(str(cfg["daily_incentive_amount"])))
        order_svc.transition(db, order, "delivered", actor, note="Delivered · OTP verified")
        partner.total_deliveries += 1
        partner.total_distance_km += a.pickup_distance_km + a.drop_distance_km
        partner.wallet_balance += a.earning + a.tip + a.bonus + a.incentive
        partner.current_lat, partner.current_lng = order.delivery_lat, order.delivery_lng
    else:
        raise bad_request("invalid_step", "Unknown delivery step.")
    db.flush()
    order_svc.publish_order(db, order)
    return a


def record_location(db: Session, partner: DeliveryPartner, lat: float, lng: float) -> None:
    partner.current_lat, partner.current_lng, partner.last_location_at = lat, lng, utcnow()
    active = db.scalar(select(DeliveryAssignment).where(DeliveryAssignment.partner_id == partner.id, DeliveryAssignment.status.in_(ACTIVE_ASSIGN)))
    db.add(DeliveryLocation(partner_id=partner.id, order_id=active.order_id if active else None, lat=lat, lng=lng))
    if active:
        publish_after_commit(db, f"order:{active.order_id}", {"type": "partner_location", "order_id": str(active.order_id), "lat": lat, "lng": lng})


# --------------------------------------------------------------------------- tracking
def _travel_minutes(km: float, speed: float) -> float:
    return max(1.5, km / max(speed, 5) * 60)


def tracking(db: Session, order: Order) -> dict:
    cfg = platform.get_group(db, "delivery")
    speed = float(cfg["avg_speed_kmh"]) * (4 if settings.demo_mode else 1)  # demo: quicker so the dot visibly moves
    maps = get_maps()
    r = order.restaurant
    rest, cust = (r.lat, r.lng), (order.delivery_lat, order.delivery_lng)
    a = db.scalar(select(DeliveryAssignment).where(DeliveryAssignment.order_id == order.id, DeliveryAssignment.status.in_(ACTIVE_ASSIGN + ("delivered",))).order_by(DeliveryAssignment.offered_at.desc()))
    partner = db.get(DeliveryPartner, order.partner_id) if order.partner_id else None
    leg2 = maps.route(rest, cust)["polyline"]
    out = {
        "order_id": str(order.id),
        "status": order.status,
        "status_label": order_svc.STATUS_LABEL.get(order.status),
        "eta_min": order_svc.eta_remaining(order),
        "eta_reason": order.eta_reason if order.status in order_svc.ACTIVE else None,
        "eta_log": order.eta_log or [],
        "restaurant": {"name": r.name, "lat": r.lat, "lng": r.lng, "emoji": r.emoji},
        "customer": {"lat": cust[0], "lng": cust[1], "label": (order.address or {}).get("line1", "Your location")},
        "route": leg2,
        "partner": None,
        "stage": "waiting",
        "progress": 0.0,
        "message": "",
        "provider": maps.name,
    }
    st = order.status
    if st in ("pending_payment", "placed"):
        out["message"] = "Waiting for the restaurant to accept your order."
        return out
    if st in ("cancelled", "rejected"):
        out["stage"], out["message"] = "cancelled", "This order was cancelled."
        return out
    if st == "delivered":
        out["stage"], out["progress"], out["message"] = "delivered", 1.0, "Delivered. Enjoy your meal!"
        out["partner"] = {**(order_svc.partner_public(db, order) or {}), "lat": cust[0], "lng": cust[1]}
        return out
    if not partner or not a:
        out["stage"] = "finding_partner"
        out["message"] = "Finding the best delivery partner near the restaurant…" if st in ("accepted", "preparing", "ready") else "Preparing your order."
        if st in ("accepted", "preparing"):
            out["message"] = "Restaurant is preparing your food. A delivery partner will be assigned shortly." if not partner else out["message"]
        return out

    now = utcnow()
    info = order_svc.partner_public(db, order) or {}
    start = db.scalar(select(DeliveryLocation).where(DeliveryLocation.order_id == order.id, DeliveryLocation.partner_id == partner.id).order_by(DeliveryLocation.recorded_at.asc()))
    origin = (start.lat, start.lng) if start else rest
    leg1 = maps.route(origin, rest)
    out["route_to_restaurant"] = leg1["polyline"]
    live = (not settings.demo_mode) and partner.last_location_at and (now - partner.last_location_at).total_seconds() < 45 and partner.current_lat is not None

    if a.status in ("accepted", "at_restaurant"):
        if a.status == "at_restaurant":
            pos, prog = rest, 1.0
        else:
            mins = _travel_minutes(leg1["distance_km"], speed)
            prog = min(0.95, ((now - a.accepted_at).total_seconds() / 60) / mins) if a.accepted_at else 0.0
            pos = lerp_point(leg1["polyline"], prog)
        out["stage"] = "at_restaurant" if a.status == "at_restaurant" else "heading_to_restaurant"
        out["message"] = "Partner is at the restaurant." if a.status == "at_restaurant" else "Partner is heading to the restaurant."
        if st == "ready" and a.status == "at_restaurant":
            out["message"] = "Your order is ready — partner is picking it up."
    else:
        if a.status == "at_customer":
            pos, prog = cust, 1.0
        else:
            mins = _travel_minutes(a.drop_distance_km or order.distance_km, speed)
            prog = min(0.95, ((now - (a.picked_up_at or now)).total_seconds() / 60) / mins)
            pos = lerp_point(leg2, prog)
        out["stage"] = "at_customer" if a.status == "at_customer" else "heading_to_customer"
        out["message"] = "Partner has arrived at your location." if a.status == "at_customer" else "On the way to you."
        if a.status == "picked_up" and st == "picked_up" and prog >= 0.8:
            out["message"] = "Partner is almost there."
    if live:
        pos = (partner.current_lat, partner.current_lng)
    out["progress"] = round(prog, 3)
    out["partner"] = {**info, "lat": pos[0], "lng": pos[1]}
    return out


# --------------------------------------------------------------------------- serialisation
def assignment_dict(db: Session, a: DeliveryAssignment) -> dict:
    o = a.order
    r = o.restaurant
    addr = o.address or {}
    now = utcnow()
    return {
        "id": str(a.id),
        "status": a.status,
        "order_id": str(o.id),
        "order_number": o.order_number,
        "order_status": o.status,
        "item_count": sum(i.quantity for i in o.items),
        "items": [{"name": i.name, "quantity": i.quantity, "is_veg": i.is_veg} for i in o.items],
        "restaurant": {"name": r.name, "emoji": r.emoji, "area": r.area, "address": r.address_line, "lat": r.lat, "lng": r.lng, "phone": r.phone},
        "drop": {"name": o.contact_name, "phone": o.contact_phone, "address": ", ".join(p for p in [addr.get("line1"), addr.get("line2"), addr.get("landmark"), addr.get("area")] if p), "lat": o.delivery_lat, "lng": o.delivery_lng, "instructions": o.delivery_instructions},
        "pickup_distance_km": a.pickup_distance_km,
        "drop_distance_km": a.drop_distance_km,
        "earning": float(a.earning),
        "bonus": float(a.bonus),
        "tip": float(a.tip),
        "incentive": float(a.incentive),
        "total_earning": float(a.earning + a.bonus + a.tip + a.incentive),
        "payment_method": o.payment_method,
        "cash_to_collect": float(o.total) if o.payment_method == "cod" and o.payment_status != "paid" else 0.0,
        "prep_remaining_min": max(0, int(((o.accepted_at or o.created_at) + timedelta(minutes=o.prep_time_min) - now).total_seconds() // 60)) if o.status in ("accepted", "preparing") else 0,
        "expires_in_sec": max(0, int((a.expires_at - now).total_seconds())) if a.status == "offered" and a.expires_at else None,
        "offered_at": a.offered_at.isoformat(),
        "delivered_at": a.delivered_at.isoformat() if a.delivered_at else None,
        "eta_min": order_svc.eta_remaining(o),
    }
