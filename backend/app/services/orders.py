"""Order lifecycle: creation, the state machine and serialisation.

Every status change goes through `transition()` – it enforces who may move an order where, writes history,
and triggers side-effects (notifications, dispatch, refunds, FoodCoins, stock, group-order sync, realtime).
"""
from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError, bad_request, conflict, forbidden
from app.core.realtime import publish_after_commit
from app.core.security import random_code, random_digits
from app.db.base import utcnow
from app.models import DeliveryAssignment, DeliveryPartner, FoodItem, Order, OrderItem, OrderStatusHistory, Payment, Restaurant, Review, User
from app.services import catalog, coupons, foodcoins, payments
from app.services.notifications import notify
from app.services.pricing import PricedLine, Quote, q2, restaurant_commission

STATUS_LABEL = {
    "pending_payment": "Awaiting payment",
    "placed": "Order placed",
    "accepted": "Restaurant accepted",
    "preparing": "Preparing your food",
    "ready": "Ready for pickup",
    "picked_up": "Picked up",
    "near_you": "Near you",
    "delivered": "Delivered",
    "cancelled": "Cancelled",
    "rejected": "Rejected by restaurant",
}
ACTIVE = ("placed", "accepted", "preparing", "ready", "picked_up", "near_you")
TERMINAL = ("delivered", "cancelled", "rejected")
CANONICAL = ["placed", "accepted", "preparing", "ready", "picked_up", "near_you", "delivered"]
TIMELINE_LABEL = {
    "placed": "Order Placed",
    "accepted": "Restaurant Accepted",
    "preparing": "Preparing",
    "ready": "Ready",
    "picked_up": "Picked Up",
    "near_you": "Near You",
    "delivered": "Delivered",
}

RULES: dict[tuple[str, str], set[str]] = {
    ("pending_payment", "placed"): {"system", "customer", "admin"},
    ("pending_payment", "cancelled"): {"customer", "system", "admin"},
    ("placed", "accepted"): {"restaurant", "admin", "system"},
    ("placed", "rejected"): {"restaurant", "admin"},
    ("placed", "cancelled"): {"customer", "admin", "system"},
    ("accepted", "preparing"): {"restaurant", "admin"},
    ("accepted", "cancelled"): {"customer", "restaurant", "admin"},
    ("preparing", "ready"): {"restaurant", "admin"},
    ("preparing", "cancelled"): {"restaurant", "admin"},
    ("ready", "picked_up"): {"delivery", "admin"},
    ("ready", "cancelled"): {"admin"},
    ("picked_up", "near_you"): {"delivery", "admin", "system"},
    ("picked_up", "delivered"): {"delivery", "admin"},
    ("picked_up", "cancelled"): {"admin"},
    ("near_you", "delivered"): {"delivery", "admin"},
    ("near_you", "cancelled"): {"admin"},
}


@dataclass
class Actor:
    role: str  # customer | restaurant | delivery | admin | system
    user_id: uuid.UUID | None = None


SYSTEM = Actor("system", None)


def new_order_number(db: Session) -> str:
    for _ in range(10):
        n = "CH" + random_code(6, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
        if not db.scalar(select(Order.id).where(Order.order_number == n)):
            return n
    return "CH" + uuid.uuid4().hex[:8].upper()


# ------------------------------------------------------------------------------ creation
def create_order(
    db: Session,
    *,
    user: User,
    restaurant: Restaurant,
    lines: list[PricedLine],
    quote: Quote,
    address: dict,
    lat: float,
    lng: float,
    contact_name: str,
    contact_phone: str,
    delivery_instructions: str | None,
    kitchen_instructions: str | None,
    payment_method: str,
    group_order_id: uuid.UUID | None = None,
) -> Order:
    issue = quote.payable_blocking_issue
    if issue:
        code = "restaurant_closed" if "closed" in issue else "not_deliverable" if "deliver" in issue else "min_order" if "Minimum" in issue else "item_unavailable" if "available" in issue else "cart_empty"
        raise conflict(code, issue)
    if quote.coupon and not quote.coupon.valid and quote.coupon.error_code != "login_required":
        raise conflict("coupon_invalid", quote.coupon.message)

    now = utcnow()
    after_offer_base = quote.subtotal - quote.offer_discount
    if quote.coupon and quote.coupon.valid and quote.coupon.coupon and quote.coupon.coupon.restaurant_id:
        after_offer_base -= quote.coupon_discount
    commission = restaurant_commission(restaurant, max(Decimal("0"), after_offer_base))
    order = Order(
        order_number=new_order_number(db),
        customer_id=user.id,
        restaurant_id=restaurant.id,
        group_order_id=group_order_id,
        status="pending_payment",
        address=address,
        delivery_lat=lat,
        delivery_lng=lng,
        contact_name=contact_name,
        contact_phone=contact_phone,
        delivery_instructions=delivery_instructions,
        kitchen_instructions=kitchen_instructions,
        distance_km=quote.distance_km,
        subtotal=quote.subtotal,
        offer_discount=quote.offer_discount,
        coupon_discount=quote.coupon_discount,
        foodcoins_discount=quote.foodcoins_discount,
        foodcoins_used=quote.foodcoins_used,
        delivery_fee=quote.delivery_fee,
        packaging_fee=quote.packaging_fee,
        platform_fee=quote.platform_fee,
        taxes=quote.taxes,
        tip=quote.tip,
        total=quote.total,
        coupon_code=quote.coupon.code if quote.coupon and quote.coupon.valid else None,
        offer_title=quote.offer_title,
        commission_amount=commission,
        restaurant_payout=q2(after_offer_base - commission),
        payment_method=payment_method,
        prep_time_min=quote.prep_time_min,
        eta_at=now + timedelta(minutes=quote.eta_min),
        delivery_otp=random_digits(4),
        foodcoins_earned=quote.coins_earn,
    )
    db.add(order)
    db.flush()

    for ln in lines:
        it = ln.food_item
        if it.stock_qty is not None:
            res = db.execute(update(FoodItem).where(FoodItem.id == it.id, FoodItem.stock_qty >= ln.quantity).values(stock_qty=FoodItem.stock_qty - ln.quantity))
            if res.rowcount == 0:
                raise conflict("item_unavailable", f"{it.name} just went out of stock.", {"item_id": str(it.id)})
        db.add(
            OrderItem(
                order_id=order.id,
                food_item_id=it.id,
                ordered_by=ln.ordered_by,
                name=it.name,
                cuisine=it.cuisine,
                is_veg=catalog.is_veg(it),
                quantity=ln.quantity,
                unit_price=ln.unit_price,
                line_total=ln.line_total,
                variant_name=ln.variant.name if ln.variant else None,
                spice_level=ln.spice_level,
                addons=[{"id": str(a.id), "name": a.name, "price": float(a.price)} for a in ln.addons],
                tags=list(it.tags or []),
                instructions=ln.instructions,
            )
        )
    if quote.coupon and quote.coupon.valid and quote.coupon.coupon:
        coupons.redeem(db, quote.coupon.coupon, user.id, order.id, quote.coupon_discount)
    if quote.foodcoins_used:
        foodcoins.debit(db, user.id, quote.foodcoins_used, "order", f"Redeemed on order {order.order_number}", str(order.id))
    db.add(OrderStatusHistory(order_id=order.id, status="pending_payment", note="Order created", actor_id=user.id, actor_role="customer"))
    db.flush()
    return order


def finalize_placement(db: Session, order: Order) -> None:
    """Called once payment is captured (or COD/wallet chosen)."""
    if order.status == "pending_payment":
        transition(db, order, "placed", SYSTEM, note="Payment confirmed" if order.payment_status == "paid" else "Pay on delivery")


def on_payment_captured(db: Session, payment: Payment) -> Order:
    """Shared post-payment hook (verify endpoint + webhook)."""
    order = db.get(Order, payment.order_id)
    if payment.group_member_id and order.group_order_id:
        from app.models import GroupOrder, GroupOrderMember
        from app.services import groups

        g, m = db.get(GroupOrder, order.group_order_id), db.get(GroupOrderMember, payment.group_member_id)
        if g and m and not m.paid:
            groups.mark_member_paid(db, g, m, payment.amount)
    elif order.status == "pending_payment":
        order.payment_status = "paid"
        finalize_placement(db, order)
    return order


def on_payment_failed(db: Session, payment: Payment) -> Order:
    order = db.get(Order, payment.order_id)
    if not payment.group_member_id:
        order.payment_status = "failed"
    notify(db, order.customer_id if not payment.group_member_id else payment.user_id, "payment_failed", "Payment failed", payment.failure_reason or "Your payment could not be completed. You can retry.", {"order_id": str(order.id)})
    return order


def expire_stale_pending(db: Session, user_id: uuid.UUID, minutes: int = 30) -> None:
    cutoff = utcnow() - timedelta(minutes=minutes)
    for o in db.scalars(select(Order).where(Order.customer_id == user_id, Order.status == "pending_payment", Order.created_at < cutoff)):
        transition(db, o, "cancelled", SYSTEM, note="Payment not completed in time", reason="Payment not completed in time")


# ------------------------------------------------------------------------------ state machine
def transition(db: Session, order: Order, to: str, actor: Actor, note: str | None = None, reason: str | None = None) -> Order:
    frm = order.status
    allowed = RULES.get((frm, to))
    if allowed is None:
        raise conflict("invalid_transition", f"An order that is '{STATUS_LABEL.get(frm, frm)}' can't move to '{STATUS_LABEL.get(to, to)}'.", {"from": frm, "to": to})
    if actor.role not in allowed:
        raise forbidden("You can't perform this step on the order.", "transition_forbidden")
    now = utcnow()
    order.status = to
    stamp = {"placed": "placed_at", "accepted": "accepted_at", "preparing": "preparing_at", "ready": "ready_at", "picked_up": "picked_up_at", "delivered": "delivered_at", "cancelled": "cancelled_at", "rejected": "cancelled_at"}.get(to)
    if stamp:
        setattr(order, stamp, now)
    db.add(OrderStatusHistory(order_id=order.id, status=to, note=note, actor_id=actor.user_id, actor_role=actor.role, created_at=now))
    db.flush()
    _side_effects(db, order, frm, to, actor, reason)
    _publish(db, order)
    _sync_group(db, order)
    return order


def _side_effects(db: Session, order: Order, frm: str, to: str, actor: Actor, reason: str | None) -> None:
    from app.services import dispatch, engagement

    num = order.order_number
    rid = order.restaurant_id
    data = {"order_id": str(order.id), "order_number": num, "status": to}
    if to == "placed":
        if order.eta_at:  # promised duration starts counting when the order is actually placed
            order.eta_at = utcnow() + (order.eta_at - order.created_at)
        notify(db, order.customer_id, "order_placed", "Order placed 🎉", f"{order.restaurant.name} will confirm shortly. Order {num}.", data)
        if order.payment_status == "paid":
            notify(db, order.customer_id, "payment_success", "Payment successful", f"₹{order.total} paid for order {num}.", data, external=False)
        owner_ids = _restaurant_user_ids(db, rid)
        for uid in owner_ids:
            notify(db, uid, "new_order", "New order received", f"{num} · ₹{order.total} · {sum(i.quantity for i in order.items)} items", data)
        publish_after_commit(db, f"restaurant:{rid}", {"type": "new_order", "order_id": str(order.id), "order_number": num})
        publish_after_commit(db, "admin", {"type": "new_order", "order_id": str(order.id)})
        if order.restaurant.auto_accept and order.restaurant.status == "approved":
            transition(db, order, "accepted", SYSTEM, note="Auto-accepted by restaurant settings")
    elif to == "accepted":
        notify(db, order.customer_id, "order_accepted", "Restaurant accepted your order", f"{order.restaurant.name} is getting started on {num}.", data)
        dispatch.offer_to_partners(db, order)
    elif to == "preparing":
        notify(db, order.customer_id, "order_preparing", "Your food is being prepared 👩‍🍳", f"Order {num} is on the stove.", data, external=False)
    elif to == "ready":
        notify(db, order.customer_id, "order_ready", "Your food is ready", "Waiting for the delivery partner to pick it up.", data, external=False)
    elif to == "picked_up":
        notify(db, order.customer_id, "order_picked_up", "Out for delivery 🛵", f"Share OTP {order.delivery_otp} with your partner at the door.", {**data, "otp": order.delivery_otp})
    elif to == "near_you":
        notify(db, order.customer_id, "order_near", "Your partner is near you", "Keep your delivery OTP handy.", data, external=False)
    elif to == "delivered":
        order.eta_reason = None
        if order.payment_method == "cod":
            order.payment_status = "paid"
            for p in db.scalars(select(Payment).where(Payment.order_id == order.id, Payment.provider == "cod")):
                p.status = "captured"
        notify(db, order.customer_id, "order_delivered", "Delivered. Enjoy your meal! 😋", f"Order {num} has been delivered. Rate your experience to earn FoodCoins.", data)
        engagement.on_order_delivered(db, order)
    elif to in ("cancelled", "rejected"):
        order.cancelled_by = actor.role
        order.cancel_reason = reason or note
        _release_resources(db, order)
        label = "was rejected by the restaurant" if to == "rejected" else "has been cancelled"
        notify(db, order.customer_id, "order_cancelled", "Order cancelled" if to == "cancelled" else "Restaurant couldn't take your order", f"Order {num} {label}." + (f" Reason: {order.cancel_reason}" if order.cancel_reason else ""), data)
        for uid in _restaurant_user_ids(db, rid):
            if actor.role != "restaurant":
                notify(db, uid, "order_cancelled", "Order cancelled", f"{num} was cancelled ({actor.role}).", data, external=False)
        if actor.role == "restaurant" and frm in ("accepted", "preparing"):
            order.restaurant.reliability_score = max(0.3, order.restaurant.reliability_score - 0.02)
        dispatch.cancel_assignments(db, order)


def _release_resources(db: Session, order: Order) -> None:
    """Restore stock/coins/coupon and refund captured money."""
    for it in order.items:
        if it.food_item_id:
            db.execute(update(FoodItem).where(FoodItem.id == it.food_item_id, FoodItem.stock_qty.is_not(None)).values(stock_qty=FoodItem.stock_qty + it.quantity))
    coupons.release(db, order.id)
    if order.foodcoins_used:
        foodcoins.credit(db, order.customer_id, order.foodcoins_used, "order", f"Refunded coins for cancelled order {order.order_number}", str(order.id), kind="refund")
    paid = list(db.scalars(select(Payment).where(Payment.order_id == order.id, Payment.status == "captured", Payment.provider != "cod")))
    for p in paid:  # split group orders can have one payment per member
        rf = payments.create_refund(db, order, p.amount, order.cancel_reason or "Order cancelled", status="approved", destination="wallet" if p.provider == "wallet" else "source", payment=p)
        payments.execute_refund(db, rf, complete_now=True)
    if not paid and order.payment_status in ("pending", "cod_pending"):
        order.payment_status = "failed" if order.payment_status == "pending" else "pending"


def _restaurant_user_ids(db: Session, restaurant_id: uuid.UUID) -> list[uuid.UUID]:
    from app.models import RestaurantStaff

    ids = list(db.scalars(select(RestaurantStaff.user_id).where(RestaurantStaff.restaurant_id == restaurant_id, RestaurantStaff.is_active.is_(True))))
    owner = db.scalar(select(Restaurant.owner_id).where(Restaurant.id == restaurant_id))
    if owner and owner not in ids:
        ids.append(owner)
    return ids


def _sync_group(db: Session, order: Order) -> None:
    if not order.group_order_id:
        return
    from app.services import groups

    groups.sync_from_order(db, order)


def _publish(db: Session, order: Order) -> None:
    msg = {"type": "order_update", "order_id": str(order.id), "order_number": order.order_number, "status": order.status, "status_label": STATUS_LABEL.get(order.status, order.status), "eta_min": eta_remaining(order), "eta_reason": order.eta_reason}
    for ch in (f"order:{order.id}", f"user:{order.customer_id}", f"restaurant:{order.restaurant_id}", "admin"):
        publish_after_commit(db, ch, msg)
    if order.partner_id:
        publish_after_commit(db, f"partner:{order.partner_id}", msg)


def publish_order(db: Session, order: Order) -> None:
    _publish(db, order)


# ------------------------------------------------------------------------------ ETA
def eta_remaining(order: Order) -> int | None:
    if order.status not in ACTIVE or not order.eta_at:
        return None
    return max(0, math.ceil((order.eta_at - utcnow()).total_seconds() / 60))


def add_eta_delay(db: Session, order: Order, minutes: int, reason: str) -> None:
    if order.status not in ACTIVE:
        raise conflict("order_not_active", "This order is no longer active.")
    if minutes < -30 or minutes > 60 or minutes == 0:
        raise bad_request("invalid_delay", "Delay must be between 1 and 60 minutes.")
    order.eta_at = (order.eta_at or utcnow()) + timedelta(minutes=minutes)
    order.eta_reason = f"{reason} {'+' if minutes > 0 else ''}{minutes} min"
    log = list(order.eta_log or [])
    log.append({"at": utcnow().isoformat(), "delta_min": minutes, "reason": reason})
    order.eta_log = log
    notify(db, order.customer_id, "order_update", "Delivery time updated", f"{reason}. New ETA is about {eta_remaining(order)} min.", {"order_id": str(order.id)}, external=False)
    _publish(db, order)


# ------------------------------------------------------------------------------ serialisation
def mask_phone(p: str | None) -> str | None:
    if not p or len(p) < 6:
        return p
    return f"+91 {p[:2]}••••••{p[-2:]}"


def order_item_dict(i: OrderItem) -> dict:
    return {
        "id": str(i.id),
        "food_item_id": str(i.food_item_id) if i.food_item_id else None,
        "name": i.name,
        "is_veg": i.is_veg,
        "quantity": i.quantity,
        "unit_price": float(i.unit_price),
        "line_total": float(i.line_total),
        "variant": i.variant_name,
        "spice_level": i.spice_level,
        "addons": i.addons or [],
        "instructions": i.instructions,
    }


def timeline(order: Order) -> list[dict]:
    first: dict[str, datetime] = {}
    for h in order.history:
        first.setdefault(h.status, h.created_at)
    steps = []
    reached = -1
    for idx, s in enumerate(CANONICAL):
        if s in first:
            reached = idx
    for idx, s in enumerate(CANONICAL):
        done = s in first or (idx <= reached and s == "near_you" and order.status == "delivered")
        steps.append(
            {
                "key": s,
                "label": TIMELINE_LABEL[s],
                "at": first[s].isoformat() if s in first else None,
                "done": done,
                "current": order.status == s or (s == "delivered" and order.status == "delivered"),
            }
        )
    if order.status in ("cancelled", "rejected"):
        steps.append({"key": order.status, "label": STATUS_LABEL[order.status], "at": order.cancelled_at.isoformat() if order.cancelled_at else None, "done": True, "current": True})
    return steps


def can_cancel_by_customer(order: Order) -> bool:
    return order.status in ("pending_payment", "placed", "accepted")


def partner_public(db: Session, order: Order) -> dict | None:
    if not order.partner_id:
        return None
    dp = db.get(DeliveryPartner, order.partner_id)
    if not dp:
        return None
    name = dp.user.profile.full_name if dp.user and dp.user.profile else "Delivery partner"
    parts = name.split()
    short = parts[0] + (f" {parts[-1][0]}." if len(parts) > 1 else "")
    return {
        "id": str(dp.id),
        "name": short,
        "phone": mask_phone(dp.user.profile.phone if dp.user and dp.user.profile else None),
        "vehicle_type": dp.vehicle_type,
        "vehicle_number": (dp.vehicle_number[:-4] + "••••") if len(dp.vehicle_number) > 4 else dp.vehicle_number,
        "rating": round(dp.rating_avg or 0, 1),
        "total_deliveries": dp.total_deliveries,
    }


def order_dict(db: Session, order: Order, viewer: str = "customer", detail: bool = True) -> dict:
    r = order.restaurant
    active = order.status in ACTIVE
    base = {
        "id": str(order.id),
        "order_number": order.order_number,
        "status": order.status,
        "status_label": STATUS_LABEL.get(order.status, order.status),
        "is_active": active,
        "payment_method": order.payment_method,
        "payment_status": order.payment_status,
        "restaurant": {"id": str(r.id), "slug": r.slug, "name": r.name, "emoji": r.emoji, "brand_hue": r.brand_hue, "area": r.area, "lat": r.lat, "lng": r.lng, "address_line": r.address_line, "phone": mask_phone(r.phone) if viewer == "customer" else r.phone},
        "items": [order_item_dict(i) for i in order.items],
        "item_count": sum(i.quantity for i in order.items),
        "total": float(order.total),
        "placed_at": (order.placed_at or order.created_at).isoformat(),
        "created_at": order.created_at.isoformat(),
        "delivered_at": order.delivered_at.isoformat() if order.delivered_at else None,
        "eta_min": eta_remaining(order),
        "eta_at": order.eta_at.isoformat() if order.eta_at and active else None,
        "eta_reason": order.eta_reason if active else None,
        "group_order_id": str(order.group_order_id) if order.group_order_id else None,
    }
    if not detail:
        return base
    base.update(
        {
            "pricing": {
                "subtotal": float(order.subtotal),
                "offer_discount": float(order.offer_discount),
                "offer_title": order.offer_title,
                "coupon_discount": float(order.coupon_discount),
                "coupon_code": order.coupon_code,
                "foodcoins_discount": float(order.foodcoins_discount),
                "foodcoins_used": order.foodcoins_used,
                "delivery_fee": float(order.delivery_fee),
                "packaging_fee": float(order.packaging_fee),
                "platform_fee": float(order.platform_fee),
                "taxes": float(order.taxes),
                "tip": float(order.tip),
                "total": float(order.total),
            },
            "address": order.address,
            "delivery_lat": order.delivery_lat,
            "delivery_lng": order.delivery_lng,
            "distance_km": order.distance_km,
            "delivery_instructions": order.delivery_instructions,
            "kitchen_instructions": order.kitchen_instructions,
            "prep_time_min": order.prep_time_min,
            "timeline": timeline(order),
            "eta_log": order.eta_log or [],
            "cancel_reason": order.cancel_reason,
            "cancelled_by": order.cancelled_by,
            "foodcoins_earned": order.foodcoins_earned if order.status == "delivered" else 0,
            "foodcoins_will_earn": order.foodcoins_earned if active else 0,
        }
    )
    if viewer == "customer":
        base["contact"] = {"name": order.contact_name, "phone": order.contact_phone}
        base["delivery_otp"] = order.delivery_otp if active and order.status in ("accepted", "preparing", "ready", "picked_up", "near_you") else None
        base["partner"] = partner_public(db, order)
        base["can_cancel"] = can_cancel_by_customer(order)
        has_review = db.scalar(select(Review.id).where(Review.order_id == order.id)) is not None
        base["has_review"] = has_review
        base["can_review"] = order.status == "delivered" and not has_review
        base["can_request_refund"] = order.status in ("delivered", "cancelled") and order.payment_status in ("paid", "partially_refunded")
    elif viewer == "restaurant":
        cust = order.customer.profile.full_name if order.customer and order.customer.profile else "Customer"
        base["contact"] = {"name": cust.split()[0] if cust else "Customer", "phone": mask_phone(order.contact_phone)}
        base["partner"] = partner_public(db, order)
        base["payout"] = {"commission": float(order.commission_amount), "net": float(order.restaurant_payout)}
    elif viewer == "delivery":
        base["contact"] = {"name": order.contact_name, "phone": order.contact_phone}
        base["restaurant"]["phone"] = r.phone
    else:  # admin
        base["contact"] = {"name": order.contact_name, "phone": order.contact_phone}
        base["customer"] = {"id": str(order.customer_id), "email": order.customer.email, "name": order.customer.profile.full_name if order.customer.profile else ""}
        base["partner"] = partner_public(db, order)
        base["payout"] = {"commission": float(order.commission_amount), "net": float(order.restaurant_payout)}
        base["history"] = [{"status": h.status, "note": h.note, "actor_role": h.actor_role, "at": h.created_at.isoformat()} for h in order.history]
    return base
