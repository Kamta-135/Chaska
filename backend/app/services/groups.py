"""Group orders: shareable invite, per-member carts, budgets, split payments and status sync."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.security import random_code
from app.db.base import utcnow
from app.models import FoodItem, GroupOrder, GroupOrderItem, GroupOrderMember, Order, Payment, Restaurant, User
from app.services import catalog, engagement, foodcoins, orders as order_svc, payments, platform, pricing
from app.services.maps import road_km
from app.services.notifications import notify
from app.services.pricing import q2

STATUS_LABEL = {
    "waiting": "Waiting for friends",
    "ordering": "Ordering",
    "locked": "Locked",
    "placed": "Order placed",
    "accepted": "Restaurant accepted",
    "preparing": "Preparing",
    "out_for_delivery": "Out for delivery",
    "delivered": "Delivered",
    "cancelled": "Cancelled",
}
ORDER_TO_GROUP = {"placed": "placed", "pending_payment": "locked", "accepted": "accepted", "preparing": "preparing", "ready": "preparing", "picked_up": "out_for_delivery", "near_you": "out_for_delivery", "delivered": "delivered", "cancelled": "cancelled", "rejected": "cancelled"}
OPEN_STATES = ("waiting", "ordering")


def get_by_code(db: Session, code: str, *, lazy_lock: bool = True) -> GroupOrder:
    g = db.scalar(select(GroupOrder).where(GroupOrder.code == code.strip().upper()))
    if not g:
        raise not_found("This group order doesn't exist or the link is wrong.", "group_not_found")
    if lazy_lock and g.status in OPEN_STATES and g.deadline_at < utcnow():
        g.status = "locked"
        db.flush()
    return g


def create(db: Session, organizer: User, restaurant: Restaurant, *, minutes: int, per_person_budget: Decimal | None, title: str | None) -> GroupOrder:
    if restaurant.status != "approved":
        raise conflict("restaurant_unavailable", "This restaurant isn't accepting orders.")
    if not 5 <= minutes <= 24 * 60:
        raise bad_request("invalid_deadline", "Choose a deadline between 5 minutes and 24 hours.")
    g = GroupOrder(
        code=random_code(6),
        organizer_id=organizer.id,
        restaurant_id=restaurant.id,
        title=title or f"{organizer.profile.full_name.split()[0]}'s group order",
        per_person_budget=per_person_budget,
        deadline_at=utcnow() + timedelta(minutes=minutes),
        status="waiting",
    )
    db.add(g)
    db.flush()
    db.add(GroupOrderMember(group_order_id=g.id, user_id=organizer.id, display_name=organizer.profile.full_name or "Organizer"))
    db.flush()
    return g


def member_of(g: GroupOrder, user: User) -> GroupOrderMember | None:
    return next((m for m in g.members if m.user_id == user.id), None)


def join(db: Session, g: GroupOrder, user: User) -> GroupOrderMember:
    m = member_of(g, user)
    if m:
        return m
    if g.status not in OPEN_STATES:
        raise conflict("group_closed", "This group order is locked — the deadline has passed or the organizer closed it.")
    if len(g.members) >= 20:
        raise conflict("group_full", "This group order is full (20 people).")
    m = GroupOrderMember(group_order_id=g.id, user_id=user.id, display_name=user.profile.full_name or "Guest")
    db.add(m)
    db.flush()
    notify(db, g.organizer_id, "group_order", "Someone joined your group order", f"{m.display_name} joined “{g.title}”.", {"group_code": g.code}, external=False)
    return m


def add_item(db: Session, g: GroupOrder, user: User, *, food_item_id: uuid.UUID, quantity: int, variant_id=None, addon_ids=None, spice_level=None, instructions=None) -> GroupOrderItem:
    m = member_of(g, user)
    if not m:
        raise forbidden("Join the group order first.", "not_a_member")
    if g.status not in OPEN_STATES:
        raise conflict("group_closed", "This group order is locked.")
    item = db.get(FoodItem, food_item_id)
    if not item or item.restaurant_id != g.restaurant_id:
        raise bad_request("wrong_restaurant", "That dish isn't on this group order's restaurant menu.")
    line = pricing.build_line(db, item, quantity=quantity, variant_id=variant_id, addon_ids=addon_ids or [], spice_level=spice_level, instructions=instructions)  # validates
    gi = GroupOrderItem(group_order_id=g.id, member_id=m.id, food_item_id=item.id, variant_id=line.variant.id if line.variant else None, quantity=quantity, spice_level=line.spice_level, addon_ids=[str(a.id) for a in line.addons], instructions=instructions)
    db.add(gi)
    if g.status == "waiting":
        g.status = "ordering"
    db.flush()
    db.refresh(g)
    return gi


def _member_lines(db: Session, g: GroupOrder) -> dict[uuid.UUID, list[pricing.PricedLine]]:
    out: dict[uuid.UUID, list[pricing.PricedLine]] = {m.id: [] for m in g.members}
    users = {m.id: m.user_id for m in g.members}
    for gi in g.items:
        ln = pricing.build_line(db, gi.food_item, quantity=gi.quantity, variant_id=gi.variant_id, addon_ids=gi.addon_ids or [], spice_level=gi.spice_level, instructions=gi.instructions, ref_id=str(gi.id), ordered_by=users.get(gi.member_id), check_stock=False)
        out.setdefault(gi.member_id, []).append(ln)
    return out


def compute(db: Session, g: GroupOrder, lat: float | None = None, lng: float | None = None) -> dict:
    """Quote the whole group order and split the payable total proportionally to each member's food."""
    per_member = _member_lines(db, g)
    all_lines = [l for ls in per_member.values() for l in ls]
    r = g.restaurant
    lat = lat if lat is not None else (g.address or {}).get("lat", r.lat)
    lng = lng if lng is not None else (g.address or {}).get("lng", r.lng)
    dist = road_km(lat, lng, r.lat, r.lng)
    checkout = g.checkout or {}
    org = db.get(User, g.organizer_id)
    qt = pricing.quote(db, r, all_lines, distance_km=dist, user=org, coupon_code=checkout.get("coupon_code"), tip=checkout.get("tip", 0)) if all_lines else pricing.Quote(lines=[], restaurant=r, distance_km=dist)
    subtotals = {mid: q2(sum((l.line_total for l in ls), Decimal("0"))) for mid, ls in per_member.items()}
    total_sub = sum(subtotals.values(), Decimal("0"))
    shares: dict[uuid.UUID, Decimal] = {}
    if total_sub > 0:
        payers = [mid for mid, s in subtotals.items() if s > 0]
        acc = Decimal("0")
        for mid in payers[:-1]:
            shares[mid] = q2(qt.total * subtotals[mid] / total_sub)
            acc += shares[mid]
        shares[payers[-1]] = q2(qt.total - acc)
    return {"per_member": per_member, "subtotals": subtotals, "shares": shares, "quote": qt, "distance_km": dist}


def group_dict(db: Session, g: GroupOrder, viewer: User | None = None) -> dict:
    data = compute(db, g)
    qt = data["quote"]
    me = member_of(g, viewer) if viewer else None
    budget = g.per_person_budget
    members = []
    for m in g.members:
        lines = data["per_member"].get(m.id, [])
        sub = data["subtotals"].get(m.id, Decimal("0"))
        members.append(
            {
                "id": str(m.id),
                "user_id": str(m.user_id),
                "name": m.display_name,
                "is_organizer": m.user_id == g.organizer_id,
                "items": [l.to_dict() for l in lines],
                "food_total": float(sub),
                "share": float(data["shares"].get(m.id, Decimal("0"))),
                "paid": m.paid,
                "over_budget": bool(budget and sub > budget),
            }
        )
    order = db.get(Order, g.order_id) if g.order_id else None
    is_open_state = g.status in OPEN_STATES and g.deadline_at > utcnow()
    return {
        "id": str(g.id),
        "code": g.code,
        "title": g.title,
        "status": g.status,
        "status_label": STATUS_LABEL.get(g.status, g.status),
        "restaurant": catalog.restaurant_dict(g.restaurant, lat=(g.address or {}).get("lat"), lng=(g.address or {}).get("lng")),
        "organizer": {"id": str(g.organizer_id), "name": next((m.display_name for m in g.members if m.user_id == g.organizer_id), "")},
        "per_person_budget": float(budget) if budget else None,
        "deadline_at": g.deadline_at.isoformat(),
        "seconds_left": max(0, int((g.deadline_at - utcnow()).total_seconds())) if g.status in OPEN_STATES else 0,
        "payment_mode": g.payment_mode,
        "share_path": f"/group-order/{g.code}",
        "members": members,
        "my_member_id": str(me.id) if me else None,
        "is_organizer": bool(viewer and viewer.id == g.organizer_id),
        "can_join": bool(viewer and not me and is_open_state),
        "can_edit": bool(me and is_open_state),
        "totals": {"food": float(qt.subtotal), "delivery_fee": float(qt.delivery_fee), "taxes": float(qt.taxes), "discount": float(qt.offer_discount + qt.coupon_discount), "total": float(qt.total), "item_count": sum(l.quantity for ls in data["per_member"].values() for l in ls)},
        "order": {"id": str(order.id), "number": order.order_number, "status": order.status, "payment_status": order.payment_status} if order else None,
        "created_at": g.created_at.isoformat(),
    }


def remove_item(db: Session, g: GroupOrder, user: User, item_id: uuid.UUID) -> None:
    gi = db.get(GroupOrderItem, item_id)
    if not gi or gi.group_order_id != g.id:
        raise not_found("Item not found.")
    m = member_of(g, user)
    if not m or (gi.member_id != m.id and user.id != g.organizer_id):
        raise forbidden("You can only remove your own items.")
    if g.status not in OPEN_STATES:
        raise conflict("group_closed", "This group order is locked.")
    db.delete(gi)
    db.flush()
    db.refresh(g)
    if not g.items and g.status == "ordering":
        g.status = "waiting"


def lock(db: Session, g: GroupOrder, user: User) -> GroupOrder:
    if user.id != g.organizer_id:
        raise forbidden("Only the organizer can lock the order.")
    if g.status not in OPEN_STATES:
        raise conflict("group_closed", "Already locked.")
    if not g.items:
        raise conflict("group_empty", "Add at least one dish before locking.")
    g.status = "locked"
    for m in g.members:
        if m.user_id != user.id:
            notify(db, m.user_id, "group_order", "Group order locked", f"“{g.title}” is locked — checkout is next.", {"group_code": g.code}, external=False)
    return g


def checkout(db: Session, g: GroupOrder, user: User, *, address: dict, lat: float, lng: float, contact_name: str, contact_phone: str, instructions: str | None, payment_mode: str, method: str, tip: Decimal, coupon_code: str | None) -> dict:
    if user.id != g.organizer_id:
        raise forbidden("Only the organizer can place the group order.")
    if g.status != "locked":
        raise conflict("not_locked", "Lock the group order before checkout.")
    if g.order_id:
        raise conflict("already_placed", "This group order was already placed.")
    if not g.items:
        raise conflict("group_empty", "Nobody has added a dish yet.")
    if payment_mode == "individual" and method == "cod":
        raise bad_request("cod_not_split", "Cash on delivery isn't available for split payments.")
    g.address = {**address, "lat": lat, "lng": lng}
    g.payment_mode = payment_mode
    g.checkout = {"tip": float(tip), "coupon_code": coupon_code, "contact_name": contact_name, "contact_phone": contact_phone, "instructions": instructions}
    data = compute(db, g, lat, lng)
    qt = data["quote"]
    lines = [l for ls in data["per_member"].values() for l in ls]
    for l in lines:  # re-validate stock/availability with the real check
        pricing.build_line(db, l.food_item, quantity=l.quantity, variant_id=l.variant.id if l.variant else None, addon_ids=[a.id for a in l.addons], spice_level=l.spice_level)
    order = order_svc.create_order(
        db, user=user, restaurant=g.restaurant, lines=lines, quote=qt, address=g.address, lat=lat, lng=lng, contact_name=contact_name, contact_phone=contact_phone,
        delivery_instructions=instructions, kitchen_instructions=None, payment_method=method, group_order_id=g.id,
    )
    g.order_id = order.id
    result: dict = {"order": order}
    if payment_mode == "organizer":
        result["payment"] = payments.initiate(db, order, method)
        if result["payment"]["kind"] in ("cod", "wallet"):
            order_svc.finalize_placement(db, order)
    else:
        order.payment_status = "pending"
        g.checkout = {**g.checkout, "shares": {str(mid): float(v) for mid, v in data["shares"].items()}}
        result["payment"] = {"kind": "split", "shares": g.checkout["shares"]}
    return result


def pay_share(db: Session, g: GroupOrder, user: User, method: str) -> dict:
    m = member_of(g, user)
    if not m:
        raise forbidden("You're not part of this group order.")
    order = db.get(Order, g.order_id) if g.order_id else None
    if not order or g.payment_mode != "individual":
        raise conflict("not_split", "This group order isn't using split payments.")
    if order.status != "pending_payment":
        raise conflict("already_paid", "Payment has already been completed.")
    if m.paid:
        raise conflict("already_paid", "You've already paid your share.")
    share = Decimal(str((g.checkout or {}).get("shares", {}).get(str(m.id), 0)))
    if share <= 0:
        raise conflict("nothing_to_pay", "You have no items in this order.")
    if method == "cod":
        raise bad_request("cod_not_split", "Cash on delivery isn't available for split payments.")
    # a fresh Payment per attempt; earlier failed ones are ignored
    prev = db.scalar(select(Payment).where(Payment.order_id == order.id, Payment.group_member_id == m.id, Payment.status == "pending"))
    if prev:
        prev.status = "failed"
        prev.failure_reason = "Superseded by a new attempt"
    info = payments.initiate(db, order, method, amount=share, group_member_id=m.id, payer_id=user.id)
    if info["kind"] == "wallet":
        mark_member_paid(db, g, m, share)
    return info


def mark_member_paid(db: Session, g: GroupOrder, m: GroupOrderMember, amount: Decimal) -> None:
    m.paid, m.paid_amount = True, amount
    db.flush()
    order = db.get(Order, g.order_id)
    payers = [mid for mid in (g.checkout or {}).get("shares", {}) if Decimal(str(g.checkout["shares"][mid])) > 0]
    paid_ids = {str(x.id) for x in g.members if x.paid}
    notify(db, g.organizer_id, "group_order", "A friend paid their share", f"{m.display_name} paid ₹{amount}.", {"group_code": g.code}, external=False)
    if all(p in paid_ids for p in payers) and order and order.status == "pending_payment":
        order.payment_status = "paid"
        order_svc.finalize_placement(db, order)


def sync_from_order(db: Session, order: Order) -> None:
    g = db.get(GroupOrder, order.group_order_id)
    if not g:
        return
    new = ORDER_TO_GROUP.get(order.status)
    if new and new != g.status:
        g.status = new
        for m in g.members:
            if m.user_id != order.customer_id and new in ("accepted", "out_for_delivery", "delivered", "cancelled"):
                notify(db, m.user_id, "group_order", f"Group order: {STATUS_LABEL[new]}", f"“{g.title}” is now {STATUS_LABEL[new].lower()}.", {"group_code": g.code, "order_id": str(order.id)}, external=False)
    if order.status == "delivered":
        cfg = platform.get_group(db, "foodcoins")
        for m in g.members:
            has_items = any(i.member_id == m.id for i in g.items)
            if m.user_id == g.organizer_id:
                foodcoins.credit(db, m.user_id, int(cfg["group_organizer_bonus"]), "group_order", f"Organised “{g.title}”", str(g.id))
                if order.customer_id != g.organizer_id:
                    engagement.bump(db, m.user_id, "group_orders")
            elif has_items:
                foodcoins.credit(db, m.user_id, int(cfg["group_member_bonus"]), "group_order", f"Joined “{g.title}”", str(g.id))
