"""Customer orders, checkout, payments, tracking, reviews, refunds (+ demo autopilot)."""
from __future__ import annotations

import uuid
from decimal import Decimal

from cachetools import TTLCache
from fastapi import APIRouter, Depends, Header, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.deps import get_current_user, require_customer
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.sanitize import ShortText, normalize_phone
from app.db.base import get_db, utcnow
from app.models import Address, Cart, CartItem, DeliveryAssignment, DeliveryPartner, FoodItem, Order, OrderItem, Payment, Refund, Review, ReviewImage, User
from app.routers.cart import cart_lines, get_cart
from app.routers.common import Pager, page_response, parse_uuid, resolve_location
from app.services import catalog, dispatch, engagement, foodcoins, payments, pricing, platform
from app.services import orders as order_svc
from app.services.orders import Actor
from app.services.maps import road_km
from app.services.notifications import notify

router = APIRouter(tags=["orders"])
_idem: TTLCache = TTLCache(maxsize=2048, ttl=600)


class AddressIn(BaseModel):
    label: str = Field("home", pattern="^(home|work|other)$")
    contact_name: ShortText | None = None
    contact_phone: str | None = None
    line1: ShortText = Field(min_length=3, max_length=200)
    line2: ShortText | None = None
    landmark: ShortText | None = None
    area: ShortText | None = None
    city: ShortText = "Indore"
    state: ShortText = "Madhya Pradesh"
    pincode: str | None = Field(None, pattern=r"^\d{6}$")
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    is_default: bool = False


class CheckoutIn(BaseModel):
    address_id: uuid.UUID | None = None
    address: AddressIn | None = None
    save_address: bool = False
    contact_name: ShortText | None = None
    contact_phone: str | None = None
    delivery_instructions: ShortText | None = Field(None, max_length=300)
    payment_method: str = Field(pattern="^(upi|card|netbanking|wallet|cod)$")


def address_snapshot(a: Address | AddressIn) -> dict:
    return {"label": a.label, "line1": a.line1, "line2": a.line2, "landmark": a.landmark, "area": a.area, "city": a.city, "state": a.state, "pincode": a.pincode, "lat": a.lat, "lng": a.lng}


def _own_order(db: Session, user: User, order_id: str) -> Order:
    o = db.get(Order, parse_uuid(order_id, "order"))
    if not o or o.customer_id != user.id:
        raise not_found("We couldn't find that order.", "order_not_found")
    return o


def payment_client_info(db: Session, order: Order) -> dict | None:
    p = db.scalar(select(Payment).where(Payment.order_id == order.id).order_by(Payment.created_at.desc()))
    return payments.payment_dict(p) if p else None


# ------------------------------------------------------------------------------------------------ checkout
@router.post("/orders", status_code=201)
def checkout(body: CheckoutIn, idempotency_key: str | None = Header(None, alias="Idempotency-Key"), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    platform.ensure_accepting_orders(db)
    ik = (str(user.id), idempotency_key) if idempotency_key else None
    if ik and ik in _idem:
        return _idem[ik]
    order_svc.expire_stale_pending(db, user.id)
    cart = get_cart(db, user)
    if not cart.items:
        raise conflict("cart_empty", "Your cart is empty.")
    if cart.group_order_id:
        raise conflict("group_cart", "Use the group order checkout for this cart.")
    if body.address_id:
        a = db.get(Address, body.address_id)
        if not a or a.user_id != user.id:
            raise not_found("Address not found.", "address_not_found")
        addr = address_snapshot(a)
    elif body.address:
        addr = address_snapshot(body.address)
        if body.save_address:
            db.add(Address(user_id=user.id, contact_name=body.address.contact_name or user.profile.full_name, contact_phone=body.address.contact_phone, **{k: v for k, v in addr.items() if k in ("label", "line1", "line2", "landmark", "area", "city", "state", "pincode", "lat", "lng")}, is_default=body.address.is_default))
    else:
        raise bad_request("address_required", "Choose a delivery address.")
    phone = normalize_phone(body.contact_phone or user.profile.phone)
    if not phone:
        raise bad_request("invalid_phone", "Add a valid 10-digit contact number so the delivery partner can reach you.")
    name = body.contact_name or user.profile.full_name or "Customer"
    r = cart.restaurant
    lines = cart_lines(db, cart, strict=True)
    dist = road_km(addr["lat"], addr["lng"], r.lat, r.lng)
    qt = pricing.quote(db, r, lines, distance_km=dist, user=user, coupon_code=cart.coupon_code, coins=cart.foodcoins_to_redeem, tip=cart.tip)
    if qt.payable_blocking_issue is None and body.payment_method == "cod" and qt.total > Decimal("5000"):
        raise conflict("cod_limit", "Cash on delivery is available up to ₹5,000. Please pay online for larger orders.")
    order = order_svc.create_order(
        db, user=user, restaurant=r, lines=lines, quote=qt, address=addr, lat=addr["lat"], lng=addr["lng"], contact_name=name, contact_phone=phone,
        delivery_instructions=body.delivery_instructions, kitchen_instructions=cart.instructions, payment_method=body.payment_method,
    )
    info = payments.initiate(db, order, body.payment_method)
    if info["kind"] in ("cod", "wallet"):
        order_svc.finalize_placement(db, order)
    for ci in list(cart.items):
        db.delete(ci)
    cart.restaurant_id, cart.coupon_code, cart.foodcoins_to_redeem, cart.tip, cart.instructions = None, None, 0, Decimal("0"), None
    db.commit()
    db.refresh(order)
    resp = {"order": order_svc.order_dict(db, order, "customer"), "payment": info}
    if ik:
        _idem[ik] = resp
    return resp


class VerifyIn(BaseModel):
    payment_id: uuid.UUID | None = None
    provider_order_id: str | None = Field(None, max_length=80)
    provider_payment_id: str | None = Field(None, max_length=80)
    signature: str | None = Field(None, max_length=200)
    razorpay_payment_id: str | None = None
    razorpay_signature: str | None = None
    outcome: str | None = Field(None, pattern="^(success|failed)$")  # mock gateway only
    reason: ShortText | None = None


@router.post("/payments/verify")
def verify_payment(body: VerifyIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Payment).where(Payment.user_id == user.id)
    if body.payment_id:
        stmt = stmt.where(Payment.id == body.payment_id)
    elif body.provider_order_id:
        stmt = stmt.where(Payment.provider_order_id == body.provider_order_id)
    else:
        raise bad_request("payment_reference_required", "Missing payment reference.")
    p = db.scalar(stmt)
    if not p:
        raise not_found("Payment not found.", "payment_not_found")
    payload = body.model_dump(exclude_none=True)
    if p.provider == "mock" and not settings.demo_mode:
        raise forbidden("Mock payments are disabled.", "mock_disabled")
    ok, reason = payments.confirm(db, p, payload)
    if p.order_id is None:  # wallet top-up
        bal = payments.on_topup_captured(db, p) if ok else None
        db.commit()
        return {"ok": ok, "message": "Money added to your wallet." if ok else (reason or "Payment could not be completed."), "payment": payments.payment_dict(p), "order": None, "wallet_balance": float(bal) if bal is not None else None}
    order = orders_hook(db, p, ok)
    db.commit()
    db.refresh(order)
    return {"ok": ok, "message": "Payment successful." if ok else (reason or "Payment could not be completed."), "payment": payments.payment_dict(p), "order": order_svc.order_dict(db, order, "customer")}


def orders_hook(db: Session, p: Payment, ok: bool) -> Order:
    return order_svc.on_payment_captured(db, p) if ok else order_svc.on_payment_failed(db, p)


class PayIn(BaseModel):
    payment_method: str = Field(pattern="^(upi|card|netbanking|wallet)$")


@router.post("/orders/{order_id}/pay")
def retry_payment(order_id: str, body: PayIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    o = _own_order(db, user, order_id)
    if o.status != "pending_payment" or o.group_order_id:
        raise conflict("not_payable", "This order doesn't need payment.")
    for p in db.scalars(select(Payment).where(Payment.order_id == o.id, Payment.status.in_(("pending", "created")))):
        p.status, p.failure_reason = "failed", "Superseded by a retry"
    info = payments.initiate(db, o, body.payment_method)
    if info["kind"] == "wallet":
        order_svc.finalize_placement(db, o)
    db.commit()
    db.refresh(o)
    return {"order": order_svc.order_dict(db, o, "customer"), "payment": info}


# ------------------------------------------------------------------------------------------------ reading
@router.get("/orders")
def list_orders(status: str = Query("all", pattern="^(all|active|past)$"), pager: Pager = Depends(), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    order_svc.expire_stale_pending(db, user.id)
    stmt = select(Order).where(Order.customer_id == user.id, Order.status != "pending_payment")
    if status == "active":
        stmt = stmt.where(Order.status.in_(order_svc.ACTIVE))
    elif status == "past":
        stmt = stmt.where(Order.status.in_(order_svc.TERMINAL))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Order.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    pending = db.scalars(select(Order).where(Order.customer_id == user.id, Order.status == "pending_payment").order_by(Order.created_at.desc())).unique().all() if pager.page == 1 and status != "past" else []
    db.commit()
    return {**page_response([order_svc.order_dict(db, o, "customer", detail=False) for o in rows], total, pager.page, pager.size), "awaiting_payment": [order_svc.order_dict(db, o, "customer", detail=False) for o in pending]}


@router.get("/orders/{order_id}")
def get_order(order_id: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    o = _own_order(db, user, order_id)
    d = order_svc.order_dict(db, o, "customer")
    d["payment"] = payment_client_info(db, o)
    d["refunds"] = [payments.refund_dict(r) for r in db.scalars(select(Refund).where(Refund.order_id == o.id).order_by(Refund.created_at.desc()))]
    return {"order": d}


class CancelIn(BaseModel):
    reason: ShortText = Field("Changed my mind", max_length=200)


@router.post("/orders/{order_id}/cancel")
def cancel_order(order_id: str, body: CancelIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    o = _own_order(db, user, order_id)
    if not order_svc.can_cancel_by_customer(o):
        raise conflict("cannot_cancel", "This order is already being prepared or is on its way, so it can't be cancelled now. Contact support if something is wrong.")
    order_svc.transition(db, o, "cancelled", Actor("customer", user.id), note="Cancelled by customer", reason=body.reason)
    db.commit()
    db.refresh(o)
    return {"order": order_svc.order_dict(db, o, "customer")}


@router.get("/orders/{order_id}/tracking")
def order_tracking(order_id: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    o = _own_order(db, user, order_id)
    dispatch.expire_offers(db)
    data = dispatch.tracking(db, o)
    data["delivery_otp"] = o.delivery_otp if o.status in ("accepted", "preparing", "ready", "picked_up", "near_you") else None
    db.commit()
    return data


@router.post("/orders/{order_id}/reorder")
def reorder(order_id: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    o = _own_order(db, user, order_id)
    cart = get_cart(db, user)
    for ci in list(cart.items):
        db.delete(ci)
    cart.coupon_code, cart.foodcoins_to_redeem, cart.group_order_id = None, 0, None
    db.flush()
    added, skipped = 0, []
    if not catalog.is_open(o.restaurant):
        db.commit()
        raise conflict("restaurant_closed", f"{o.restaurant.name} is closed right now.")
    for it in o.items:
        item = db.get(FoodItem, it.food_item_id) if it.food_item_id else None
        if not item or not item.is_available:
            skipped.append(it.name)
            continue
        variant = next((v for v in item.variants if v.name == it.variant_name), None)
        try:
            ids = [a["id"] for a in (it.addons or [])]
            line = pricing.build_line(db, item, quantity=it.quantity, variant_id=variant.id if variant else None, addon_ids=ids, spice_level=it.spice_level)
        except Exception:
            try:
                line = pricing.build_line(db, item, quantity=it.quantity)
            except Exception:
                skipped.append(it.name)
                continue
        db.add(CartItem(cart_id=cart.id, food_item_id=item.id, variant_id=line.variant.id if line.variant else None, quantity=it.quantity, spice_level=line.spice_level, addon_ids=sorted(str(a.id) for a in line.addons), instructions=it.instructions))
        added += 1
    cart.restaurant_id = o.restaurant_id if added else None
    db.commit()
    return {"added": added, "skipped": skipped}


# ------------------------------------------------------------------------------------------------ reviews
class ReviewIn(BaseModel):
    food: int = Field(ge=1, le=5)
    packaging: int = Field(ge=1, le=5)
    restaurant: int = Field(ge=1, le=5)
    delivery: int | None = Field(None, ge=1, le=5)
    overall: int = Field(ge=1, le=5)
    comment: ShortText | None = Field(None, max_length=1000)
    image_urls: list[str] = Field(default_factory=list, max_length=4)


def _valid_media_url(u: str) -> bool:
    return u.startswith("/media/") or (settings.supabase_url and u.startswith(settings.supabase_url + "/storage/v1/object/public/"))


@router.post("/orders/{order_id}/review", status_code=201)
def create_review(order_id: str, body: ReviewIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    o = _own_order(db, user, order_id)
    if o.status != "delivered":
        raise conflict("not_delivered", "You can review an order once it's delivered.")
    if db.scalar(select(Review.id).where(Review.order_id == o.id)):
        raise conflict("already_reviewed", "You've already reviewed this order.")
    if o.partner_id and body.delivery is None:
        raise bad_request("delivery_rating_required", "Please rate the delivery too.")
    if any(not _valid_media_url(u) for u in body.image_urls):
        raise bad_request("invalid_image", "Photos must be uploaded through Chaska first.")
    rv = Review(order_id=o.id, customer_id=user.id, restaurant_id=o.restaurant_id, partner_id=o.partner_id, rating_food=body.food, rating_packaging=body.packaging, rating_restaurant=body.restaurant, rating_delivery=body.delivery, rating_overall=body.overall, comment=body.comment or None)
    db.add(rv)
    db.flush()
    for u in body.image_urls:
        db.add(ReviewImage(review_id=rv.id, url=u))
    catalog.recompute_restaurant_rating(db, o.restaurant_id)
    for it in o.items:
        fi = db.get(FoodItem, it.food_item_id) if it.food_item_id else None
        if fi:
            n = max(fi.order_count, 1)
            fi.rating_avg = round(((fi.rating_avg or body.food) * n + body.food) / (n + 1), 2)
    if o.partner_id and body.delivery:
        dp = db.get(DeliveryPartner, o.partner_id)
        if dp:
            dp.rating_avg = round(((dp.rating_avg * dp.rating_count) + body.delivery) / (dp.rating_count + 1), 2)
            dp.rating_count += 1
    cfg = platform_cfg(db)
    coins = int(cfg["review_bonus"]) + (int(cfg["photo_review_bonus"]) if body.image_urls else 0)
    foodcoins.credit(db, user.id, coins, "review", f"Review for {o.restaurant.name}", str(rv.id))
    engagement.bump(db, user.id, "reviews")
    from app.models import RestaurantStaff

    for uid in order_svc._restaurant_user_ids(db, o.restaurant_id):
        notify(db, uid, "review", "New review", f"{body.overall}★ from {user.profile.full_name.split()[0]}", {"review_id": str(rv.id)}, external=False)
    db.commit()
    return {"ok": True, "coins_earned": coins, "review_id": str(rv.id)}


def platform_cfg(db: Session) -> dict:
    from app.services import platform

    return platform.get_group(db, "foodcoins")


@router.get("/orders/{order_id}/review")
def get_review(order_id: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    from app.routers.public import review_dict

    o = _own_order(db, user, order_id)
    rv = db.scalar(select(Review).where(Review.order_id == o.id))
    return {"review": review_dict(rv) if rv else None}


# ------------------------------------------------------------------------------------------------ refunds
class RefundRequestIn(BaseModel):
    reason: ShortText = Field(min_length=5, max_length=300)
    amount: float | None = Field(None, gt=0)


@router.post("/orders/{order_id}/refund-request", status_code=201)
def request_refund(order_id: str, body: RefundRequestIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    o = _own_order(db, user, order_id)
    if o.payment_status not in ("paid", "partially_refunded") or o.status not in ("delivered", "cancelled"):
        raise conflict("not_refundable", "Only paid, delivered or cancelled orders can be refunded.")
    open_req = db.scalar(select(Refund.id).where(Refund.order_id == o.id, Refund.status.in_(("requested", "approved", "processing"))))
    if open_req:
        raise conflict("refund_in_progress", "A refund request for this order is already in progress.")
    done = db.scalar(select(func.coalesce(func.sum(Refund.amount), 0)).where(Refund.order_id == o.id, Refund.status == "completed")) or 0
    max_amt = Decimal(str(o.total)) - Decimal(str(done))
    amount = Decimal(str(body.amount)) if body.amount else max_amt
    if amount > max_amt or amount <= 0:
        raise bad_request("invalid_amount", f"You can request up to ₹{max_amt}.")
    rf = payments.create_refund(db, o, amount, body.reason, status="requested", requested_by=user.id)
    from app.services import support as support_svc

    support_svc.open_ticket(db, user, category="refund_request", subject=f"Refund request · {o.order_number}", description=body.reason, order=o)
    db.commit()
    return {"refund": payments.refund_dict(rf)}


# ------------------------------------------------------------------------------------------------ demo autopilot
STEP_HELP = {
    "placed": "Restaurant accepted the order",
    "accepted": "Kitchen started preparing",
    "preparing": "Food is ready",
    "ready": "Partner picked the order up",
    "picked_up": "Partner reached your door",
    "near_you": "Delivered with OTP",
}


@router.post("/demo/orders/{order_id}/advance")
def demo_advance(order_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """DEMO_MODE only: plays the restaurant and delivery partner so one person can see the whole lifecycle."""
    if not settings.demo_mode:
        raise forbidden("Demo controls are disabled.", "demo_only")
    o = db.get(Order, parse_uuid(order_id, "order"))
    if not o or (o.customer_id != user.id and user.role_name != "admin"):
        raise not_found("We couldn't find that order.", "order_not_found")
    owner_actor = Actor("restaurant", o.restaurant.owner_id)
    st = o.status
    if st == "pending_payment":
        raise conflict("payment_pending", "Complete the payment first.")
    if st == "placed":
        order_svc.transition(db, o, "accepted", owner_actor, note="Accepted (demo)")
    elif st == "accepted":
        order_svc.transition(db, o, "preparing", owner_actor, note="Preparing (demo)")
    elif st == "preparing":
        order_svc.transition(db, o, "ready", owner_actor, note="Ready (demo)")
    elif st in ("ready", "picked_up", "near_you"):
        a = _demo_assignment(db, o)
        if st == "ready":
            if a.status == "accepted":
                dispatch.advance(db, a, a.partner, "arrived_restaurant")
            dispatch.advance(db, a, a.partner, "picked_up")
        elif st == "picked_up":
            dispatch.advance(db, a, a.partner, "arrived_customer")
        else:
            dispatch.advance(db, a, a.partner, "delivered", o.delivery_otp)
    else:
        raise conflict("order_finished", "This order is already complete.")
    db.commit()
    db.refresh(o)
    return {"order": order_svc.order_dict(db, o, "customer"), "done": STEP_HELP.get(st, "Done")}


def _demo_assignment(db: Session, o: Order) -> DeliveryAssignment:
    a = db.scalar(select(DeliveryAssignment).where(DeliveryAssignment.order_id == o.id, DeliveryAssignment.status.in_(dispatch.ACTIVE_ASSIGN)))
    if a:
        return a
    a = db.scalar(select(DeliveryAssignment).where(DeliveryAssignment.order_id == o.id, DeliveryAssignment.status == "offered"))
    if not a:
        p = db.scalar(select(DeliveryPartner).where(DeliveryPartner.status == "approved").order_by(DeliveryPartner.is_online.desc(), DeliveryPartner.created_at))
        if not p:
            raise conflict("no_partner", "No delivery partners are available in this demo.")
        if not p.is_online:
            p.is_online = True
        if p.current_lat is None:
            p.current_lat, p.current_lng = o.restaurant.lat + 0.01, o.restaurant.lng + 0.01
        db.flush()
        a = dispatch.offer_to_partners(db, o)
        if not a:  # partner busy elsewhere – force a fresh offer to the first free one
            raise conflict("no_partner", "All delivery partners are busy right now.")
    dispatch.accept(db, a, a.partner)
    return a
