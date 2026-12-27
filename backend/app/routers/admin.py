"""Admin panel API: users, restaurants & partners approval, orders, payments, refunds, payouts, coupons, offers,
reviews, support/disputes, FoodCoins & challenges, analytics, platform settings and audit log."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings as app_settings
from app.core.deps import require_admin
from app.core.errors import bad_request, conflict, not_found
from app.core.realtime import publish_after_commit
from app.core.sanitize import ShortText
from app.db.base import get_db, utcnow
from app.models import (
    AdminAction,
    Challenge,
    Coupon,
    CouponUsage,
    DeliveryAssignment,
    DeliveryPartner,
    FoodcoinsTransaction,
    FoodcoinsWallet,
    FoodItem,
    Notification,
    Offer,
    Order,
    Payment,
    PayoutRequest,
    Refund,
    Restaurant,
    RestaurantDocument,
    Review,
    Role,
    SupportMessage,
    SupportTicket,
    User,
)
from app.routers.common import Pager, page_response, parse_uuid
from app.routers.delivery_portal import partner_dict
from app.routers.public import clear_caches, review_dict
from app.routers.restaurant_menu import CouponIn, OfferIn, _coupon, _fill_coupon, _offer
from app.routers.restaurant_portal import restaurant_admin_dict
from app.services import accounts, analytics, foodcoins, payments, platform, storage, support
from app.services import orders as order_svc
from app.services.catalog import recompute_restaurant_rating
from app.services.notifications import notify
from app.services.orders import Actor
from app.services.pricing import q2

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_admin)])


def audit(db: Session, admin: User, action: str, entity_type: str, entity_id: str | None = None, details: dict | None = None) -> None:
    db.add(AdminAction(admin_id=admin.id, action=action, entity_type=entity_type, entity_id=entity_id, details=details or {}))


def _like(q: str) -> str:
    return f"%{q.strip().replace('%', '').replace('_', '')}%"


# =============================================================================================== dashboard
@router.get("/dashboard")
def dashboard(range: str = Query("7d", pattern="^(today|7d|30d|90d|custom)$"), start: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), end: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), db: Session = Depends(get_db)):
    data = analytics.admin_analytics(db, range, start, end)
    count = lambda stmt: db.scalar(select(func.count()).select_from(stmt.subquery())) or 0  # noqa: E731
    data["attention"] = {
        "pending_restaurants": count(select(Restaurant.id).where(Restaurant.status == "pending")),
        "pending_partners": count(select(DeliveryPartner.id).where(DeliveryPartner.status == "pending")),
        "open_tickets": count(select(SupportTicket.id).where(SupportTicket.status.in_(("open", "in_progress")))),
        "urgent_tickets": count(select(SupportTicket.id).where(SupportTicket.status.in_(("open", "in_progress")), SupportTicket.priority == "urgent")),
        "pending_refunds": count(select(Refund.id).where(Refund.status == "requested")),
        "pending_payouts": count(select(PayoutRequest.id).where(PayoutRequest.status == "requested")),
        "flagged_reviews": count(select(Review.id).where(Review.status == "flagged")),
        "stuck_orders": count(select(Order.id).where(Order.status == "placed", Order.placed_at < utcnow() - timedelta(minutes=10))),
    }
    data["live"] = {
        "active_orders": count(select(Order.id).where(Order.status.in_(order_svc.ACTIVE))),
        "online_partners": count(select(DeliveryPartner.id).where(DeliveryPartner.is_online.is_(True))),
        "open_restaurants": count(select(Restaurant.id).where(Restaurant.status == "approved", Restaurant.is_paused.is_(False))),
        "customers": count(select(User.id).join(Role, Role.id == User.role_id).where(Role.name == "customer")),
    }
    recent = db.scalars(select(Order).where(Order.status != "pending_payment").order_by(Order.created_at.desc()).limit(8)).unique().all()
    data["recent_orders"] = [order_svc.order_dict(db, o, "admin", detail=False) | {"customer_name": o.customer.profile.full_name if o.customer.profile else ""} for o in recent]
    return data


@router.get("/analytics")
def analytics_view(range: str = Query("30d", pattern="^(today|7d|30d|90d|custom)$"), start: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), end: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), db: Session = Depends(get_db)):
    return analytics.admin_analytics(db, range, start, end)


# =============================================================================================== users
def _user_row(db: Session, u: User) -> dict:
    p = u.profile
    return {"id": str(u.id), "email": u.email, "name": p.full_name if p else "", "phone": p.phone if p else None, "role": u.role_name, "is_active": u.is_active, "email_verified": u.email_verified, "provider": u.auth_provider, "wallet_balance": float(p.wallet_balance) if p else 0.0, "created_at": u.created_at.isoformat(), "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None}


@router.get("/users")
def list_users(role: str | None = Query(None, pattern="^(all|customer|restaurant|delivery|admin)$"), status: str = Query("all", pattern="^(all|active|disabled)$"), q: str | None = Query(None, max_length=60), pager: Pager = Depends(), db: Session = Depends(get_db)):
    from app.models import Profile

    stmt = select(User).join(Role, Role.id == User.role_id).outerjoin(Profile, Profile.user_id == User.id)
    if role and role != "all":
        stmt = stmt.where(Role.name == role)
    if status != "all":
        stmt = stmt.where(User.is_active.is_(status == "active"))
    if q:
        stmt = stmt.where(or_(User.email.ilike(_like(q)), Profile.full_name.ilike(_like(q)), Profile.phone.ilike(_like(q))))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(User.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    role_counts = dict(db.execute(select(Role.name, func.count(User.id)).join(User, User.role_id == Role.id).group_by(Role.name)).all())
    return {**page_response([_user_row(db, u) for u in rows], total, pager.page, pager.size), "role_counts": role_counts}


def _user(db: Session, uid: str) -> User:
    u = db.get(User, parse_uuid(uid, "user"))
    if not u:
        raise not_found("User not found.", "user_not_found")
    return u


@router.get("/users/{user_id}")
def user_detail(user_id: str, db: Session = Depends(get_db)):
    u = _user(db, user_id)
    d = _user_row(db, u)
    orders = db.execute(select(func.count(), func.coalesce(func.sum(Order.total), 0)).where(Order.customer_id == u.id, Order.status == "delivered")).one()
    d["orders_delivered"], d["lifetime_spend"] = int(orders[0]), float(orders[1])
    d["tickets"] = db.scalar(select(func.count()).select_from(SupportTicket).where(SupportTicket.user_id == u.id)) or 0
    if u.role_name == "customer":
        d["foodcoins"] = foodcoins.get_wallet(db, u.id).balance
        d["recent_orders"] = [order_svc.order_dict(db, o, "admin", detail=False) for o in db.scalars(select(Order).where(Order.customer_id == u.id, Order.status != "pending_payment").order_by(Order.created_at.desc()).limit(8)).unique()]
    return {"user": d}


class UserStatusIn(BaseModel):
    is_active: bool
    reason: ShortText | None = Field(None, max_length=200)


@router.post("/users/{user_id}/status")
def set_user_status(user_id: str, body: UserStatusIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = _user(db, user_id)
    if u.id == admin.id:
        raise bad_request("self_action", "You can't deactivate your own account.")
    if u.role_name == "admin" and not body.is_active:
        raise bad_request("admin_protected", "Admin accounts can't be deactivated here.")
    u.is_active = body.is_active
    if not body.is_active:
        dp = accounts.partner_for_user(db, u)
        if dp:
            dp.is_online = False
    audit(db, admin, "user.activate" if body.is_active else "user.deactivate", "user", str(u.id), {"reason": body.reason})
    db.commit()
    return {"user": _user_row(db, u)}


class CoinAdjustIn(BaseModel):
    amount: int = Field(ge=-100000, le=100000)
    reason: ShortText = Field(min_length=3, max_length=200)

    @model_validator(mode="after")
    def _nz(self):
        if self.amount == 0:
            raise ValueError("Enter a non-zero amount.")
        return self


@router.post("/users/{user_id}/foodcoins")
def adjust_coins(user_id: str, body: CoinAdjustIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = _user(db, user_id)
    if u.role_name != "customer":
        raise bad_request("not_customer", "FoodCoins only apply to customer accounts.")
    if body.amount > 0:
        foodcoins.credit(db, u.id, body.amount, "admin", body.reason, None, kind="adjust")
    else:
        w = foodcoins.get_wallet(db, u.id)
        if w.balance < -body.amount:
            raise conflict("insufficient_coins", "The customer doesn't have that many coins.")
        foodcoins.debit(db, u.id, -body.amount, "admin", body.reason, None, kind="adjust")
    notify(db, u.id, "foodcoins", "FoodCoins updated", f"{'+' if body.amount > 0 else ''}{body.amount} coins · {body.reason}", None, external=False)
    audit(db, admin, "foodcoins.adjust", "user", str(u.id), {"amount": body.amount, "reason": body.reason})
    db.commit()
    return {"balance": foodcoins.get_wallet(db, u.id).balance}


# =============================================================================================== restaurants
@router.get("/restaurants")
def list_restaurants(status: str = Query("all", pattern="^(all|pending|approved|rejected|suspended)$"), q: str | None = Query(None, max_length=60), pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(Restaurant)
    if status != "all":
        stmt = stmt.where(Restaurant.status == status)
    if q:
        stmt = stmt.where(or_(Restaurant.name.ilike(_like(q)), Restaurant.area.ilike(_like(q)), Restaurant.email.ilike(_like(q))))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Restaurant.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    ids = [r.id for r in rows]
    stats = {rid: (n, float(g)) for rid, n, g in db.execute(select(Order.restaurant_id, func.count(), func.coalesce(func.sum(Order.total), 0)).where(Order.restaurant_id.in_(ids or [uuid.uuid4()]), Order.status == "delivered").group_by(Order.restaurant_id))}
    docs = {rid: n for rid, n in db.execute(select(RestaurantDocument.restaurant_id, func.count()).where(RestaurantDocument.restaurant_id.in_(ids or [uuid.uuid4()])).group_by(RestaurantDocument.restaurant_id))}
    counts = dict(db.execute(select(Restaurant.status, func.count()).group_by(Restaurant.status)).all())
    items = []
    for r in rows:
        d = restaurant_admin_dict(r, include_private=False)
        d["orders_delivered"], d["gmv"] = stats.get(r.id, (0, 0.0))
        d["document_count"] = docs.get(r.id, 0)
        items.append(d)
    return {**page_response(items, total, pager.page, pager.size), "status_counts": {k: counts.get(k, 0) for k in ("pending", "approved", "rejected", "suspended")}}


def _restaurant(db: Session, rid: str) -> Restaurant:
    r = db.get(Restaurant, parse_uuid(rid, "restaurant"))
    if not r:
        raise not_found("Restaurant not found.", "restaurant_not_found")
    return r


def _doc_dict(d: RestaurantDocument) -> dict:
    return {"id": str(d.id), "doc_type": d.doc_type, "original_name": d.original_name, "status": d.status, "uploaded_at": d.uploaded_at.isoformat(), "file_path": f"/admin/documents/{d.id}/file"}


@router.get("/restaurants/{restaurant_id}")
def restaurant_detail(restaurant_id: str, db: Session = Depends(get_db)):
    r = _restaurant(db, restaurant_id)
    d = restaurant_admin_dict(r, include_private=True)
    # admins verify compliance numbers, so show them unmasked here
    d.update({"pan_no": r.pan_no, "bank_account_no": r.bank_account_no})
    d["documents"] = [_doc_dict(x) for x in r.documents]
    d["menu_items"] = db.scalar(select(func.count()).select_from(FoodItem).where(FoodItem.restaurant_id == r.id)) or 0
    owner = db.get(User, r.owner_id) if r.owner_id else None
    d["owner"] = {"id": str(owner.id), "email": owner.email, "name": owner.profile.full_name if owner.profile else ""} if owner else None
    return {"restaurant": d}


class RestaurantStatusIn(BaseModel):
    status: Literal["approved", "rejected", "suspended", "pending"]
    note: ShortText | None = Field(None, max_length=300)


@router.post("/restaurants/{restaurant_id}/status")
def set_restaurant_status(restaurant_id: str, body: RestaurantStatusIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    r = _restaurant(db, restaurant_id)
    if body.status in ("rejected", "suspended") and not body.note:
        raise bad_request("note_required", "Add a note so the restaurant knows why.")
    old = r.status
    r.status, r.status_note = body.status, body.note
    if body.status == "approved" and not r.is_paused:
        r.is_paused = False
    if r.owner_id:
        msg = {"approved": "Your restaurant is approved — you can start receiving orders!", "rejected": f"Your application was not approved. {body.note or ''}", "suspended": f"Your restaurant has been suspended. {body.note or ''}", "pending": "Your restaurant is back under review."}[body.status]
        notify(db, r.owner_id, "restaurant_status", f"Restaurant {body.status}", msg.strip(), {"restaurant_id": str(r.id)})
    audit(db, admin, f"restaurant.{body.status}", "restaurant", str(r.id), {"from": old, "note": body.note})
    db.commit()
    clear_caches()
    return {"restaurant": restaurant_admin_dict(r, include_private=False)}


class CommissionIn(BaseModel):
    commission_pct: float = Field(ge=0, le=50)


@router.put("/restaurants/{restaurant_id}/commission")
def set_commission(restaurant_id: str, body: CommissionIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    r = _restaurant(db, restaurant_id)
    old = float(r.commission_pct)
    r.commission_pct = Decimal(str(body.commission_pct))
    audit(db, admin, "restaurant.commission", "restaurant", str(r.id), {"from": old, "to": body.commission_pct})
    db.commit()
    return {"restaurant": restaurant_admin_dict(r, include_private=False)}


@router.get("/documents/{doc_id}/file")
def document_file(doc_id: str, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Private compliance documents are only ever streamed to authenticated admins (never a public URL)."""
    d = db.get(RestaurantDocument, parse_uuid(doc_id, "document"))
    if not d:
        raise not_found("Document not found.", "document_not_found")
    data, mime = storage.get_storage().read(d.storage_path)
    audit(db, admin, "document.view", "restaurant_document", str(d.id), {"restaurant_id": str(d.restaurant_id)})
    db.commit()
    return Response(content=data, media_type=mime, headers={"Cache-Control": "private, no-store", "Content-Disposition": f'inline; filename="{d.doc_type}"', "X-Content-Type-Options": "nosniff"})


class DocReviewIn(BaseModel):
    status: Literal["verified", "rejected", "pending"]


@router.post("/documents/{doc_id}/review")
def review_document(doc_id: str, body: DocReviewIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    d = db.get(RestaurantDocument, parse_uuid(doc_id, "document"))
    if not d:
        raise not_found("Document not found.", "document_not_found")
    d.status, d.reviewed_by = body.status, admin.id
    audit(db, admin, f"document.{body.status}", "restaurant_document", str(d.id), {"restaurant_id": str(d.restaurant_id), "type": d.doc_type})
    db.commit()
    return {"document": _doc_dict(d)}


# =============================================================================================== delivery partners
@router.get("/partners")
def list_partners(status: str = Query("all", pattern="^(all|pending|approved|rejected|suspended)$"), q: str | None = Query(None, max_length=60), pager: Pager = Depends(), db: Session = Depends(get_db)):
    from app.models import Profile

    stmt = select(DeliveryPartner).join(User, User.id == DeliveryPartner.user_id).outerjoin(Profile, Profile.user_id == User.id)
    if status != "all":
        stmt = stmt.where(DeliveryPartner.status == status)
    if q:
        stmt = stmt.where(or_(Profile.full_name.ilike(_like(q)), User.email.ilike(_like(q)), DeliveryPartner.vehicle_number.ilike(_like(q))))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(DeliveryPartner.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    counts = dict(db.execute(select(DeliveryPartner.status, func.count()).group_by(DeliveryPartner.status)).all())
    return {**page_response([partner_dict(db, p) for p in rows], total, pager.page, pager.size), "status_counts": {k: counts.get(k, 0) for k in ("pending", "approved", "rejected", "suspended")}}


def _partner(db: Session, pid: str) -> DeliveryPartner:
    p = db.get(DeliveryPartner, parse_uuid(pid, "partner"))
    if not p:
        raise not_found("Delivery partner not found.", "partner_not_found")
    return p


class PartnerStatusIn(BaseModel):
    status: Literal["approved", "rejected", "suspended", "pending"]
    note: ShortText | None = Field(None, max_length=300)
    licence_verified: bool | None = None
    id_verified: bool | None = None


@router.post("/partners/{partner_id}/status")
def set_partner_status(partner_id: str, body: PartnerStatusIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    p = _partner(db, partner_id)
    if body.status in ("rejected", "suspended") and not body.note:
        raise bad_request("note_required", "Add a note so the partner knows why.")
    if body.status == "approved" and not ((body.licence_verified if body.licence_verified is not None else p.licence_verified) and (body.id_verified if body.id_verified is not None else p.id_verified)):
        raise bad_request("verification_required", "Verify the licence and ID before approving.")
    old = p.status
    p.status, p.status_note = body.status, body.note
    if body.licence_verified is not None:
        p.licence_verified = body.licence_verified
    if body.id_verified is not None:
        p.id_verified = body.id_verified
    if body.status != "approved":
        p.is_online = False
    notify(db, p.user_id, "partner_status", f"Delivery account {body.status}", {"approved": "You're approved — go online to start earning!", "rejected": f"Your application wasn't approved. {body.note or ''}", "suspended": f"Your account has been suspended. {body.note or ''}", "pending": "Your account is back under review."}[body.status].strip())
    audit(db, admin, f"partner.{body.status}", "delivery_partner", str(p.id), {"from": old, "note": body.note})
    db.commit()
    return {"partner": partner_dict(db, p)}


# =============================================================================================== orders
@router.get("/orders")
def list_orders(status: str = Query("all", pattern="^(all|active|pending_payment|placed|accepted|preparing|ready|picked_up|near_you|delivered|cancelled|rejected)$"), restaurant_id: str | None = None, q: str | None = Query(None, max_length=40), pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(Order)
    if status == "active":
        stmt = stmt.where(Order.status.in_(order_svc.ACTIVE))
    elif status != "all":
        stmt = stmt.where(Order.status == status)
    if restaurant_id:
        stmt = stmt.where(Order.restaurant_id == parse_uuid(restaurant_id, "restaurant"))
    if q:
        stmt = stmt.where(Order.order_number.ilike(_like(q)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Order.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    items = [order_svc.order_dict(db, o, "admin", detail=False) | {"customer_name": o.customer.profile.full_name if o.customer.profile else "", "customer_email": o.customer.email} for o in rows]
    return page_response(items, total, pager.page, pager.size)


def _order(db: Session, oid: str) -> Order:
    o = db.get(Order, parse_uuid(oid, "order"))
    if not o:
        raise not_found("Order not found.", "order_not_found")
    return o


@router.get("/orders/{order_id}")
def order_detail(order_id: str, db: Session = Depends(get_db)):
    o = _order(db, order_id)
    d = order_svc.order_dict(db, o, "admin")
    d["payments"] = [payments.payment_dict(p) for p in db.scalars(select(Payment).where(Payment.order_id == o.id).order_by(Payment.created_at))]
    d["refunds"] = [payments.refund_dict(r) for r in db.scalars(select(Refund).where(Refund.order_id == o.id).order_by(Refund.created_at.desc()))]
    d["tickets"] = [support.ticket_dict(t) for t in db.scalars(select(SupportTicket).where(SupportTicket.order_id == o.id)).unique()]
    return {"order": d}


class AdminStatusIn(BaseModel):
    status: Literal["accepted", "preparing", "ready", "picked_up", "near_you", "delivered", "cancelled"]
    note: ShortText = Field(min_length=3, max_length=300)


@router.post("/orders/{order_id}/status")
def override_status(order_id: str, body: AdminStatusIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    o = _order(db, order_id)
    old = o.status
    order_svc.transition(db, o, body.status, Actor("admin", admin.id), note=f"Admin: {body.note}", reason=body.note if body.status == "cancelled" else None)
    audit(db, admin, "order.status", "order", str(o.id), {"from": old, "to": body.status, "note": body.note})
    db.commit()
    db.refresh(o)
    return {"order": order_svc.order_dict(db, o, "admin")}


class AssignIn(BaseModel):
    partner_id: uuid.UUID


@router.post("/orders/{order_id}/assign")
def assign_partner(order_id: str, body: AssignIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Manual dispatch: offer an accepted order to a specific online partner."""
    from app.services import dispatch

    o = _order(db, order_id)
    p = db.get(DeliveryPartner, body.partner_id)
    if not p or p.status != "approved":
        raise not_found("Delivery partner not available.", "partner_not_found")
    if o.status not in ("accepted", "preparing", "ready") or o.partner_id:
        raise conflict("not_assignable", "This order can't be assigned right now.")
    if dispatch.partner_busy(db, p.id):
        raise conflict("partner_busy", "That partner already has an active delivery.")
    dispatch.cancel_assignments(db, o)
    r = o.restaurant
    pickup = dispatch.road_km(p.current_lat if p.current_lat is not None else r.lat, p.current_lng if p.current_lng is not None else r.lng, r.lat, r.lng)
    earning, peak = dispatch.compute_earning(db, pickup, o.distance_km, o)
    a = DeliveryAssignment(order_id=o.id, partner_id=p.id, status="offered", pickup_distance_km=round(pickup, 1), drop_distance_km=round(o.distance_km, 1), earning=earning, bonus=peak, tip=o.tip, expires_at=utcnow() + timedelta(minutes=5))
    db.add(a)
    db.flush()
    notify(db, p.user_id, "delivery_request", "New delivery request", f"{r.name} · assigned by Chaska support", {"assignment_id": str(a.id), "order_id": str(o.id)}, external=False)
    publish_after_commit(db, f"partner:{p.id}", {"type": "delivery_request", "assignment_id": str(a.id)})
    audit(db, admin, "order.assign", "order", str(o.id), {"partner_id": str(p.id)})
    db.commit()
    return {"ok": True}


# =============================================================================================== payments & refunds
@router.get("/payments")
def list_payments(status: str = Query("all", pattern="^(all|created|pending|captured|failed|refunded|partially_refunded)$"), method: str | None = Query(None, pattern="^(upi|card|netbanking|wallet|cod)$"), pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(Payment).where(Payment.order_id.is_not(None))  # wallet top-ups aren't order revenue
    if status != "all":
        stmt = stmt.where(Payment.status == status)
    if method:
        stmt = stmt.where(Payment.method == method)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Payment.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).all()
    ords = {o.id: o for o in db.scalars(select(Order).where(Order.id.in_([p.order_id for p in rows] or [uuid.uuid4()]))).unique()}
    items = [payments.payment_dict(p) | {"order_number": ords[p.order_id].order_number if p.order_id in ords else None, "user_id": str(p.user_id)} for p in rows]
    agg = db.execute(select(Payment.status, func.count(), func.coalesce(func.sum(Payment.amount), 0)).where(Payment.order_id.is_not(None)).group_by(Payment.status)).all()
    by_method = db.execute(select(Payment.method, func.coalesce(func.sum(Payment.amount), 0)).where(Payment.order_id.is_not(None), Payment.status.in_(("captured", "partially_refunded", "refunded"))).group_by(Payment.method)).all()
    return {**page_response(items, total, pager.page, pager.size), "summary": {s: {"count": int(c), "amount": float(a)} for s, c, a in agg}, "by_method": {m: float(a) for m, a in by_method}, "gateway": payments.settings_provider_name()}


@router.get("/refunds")
def list_refunds(status: str = Query("all", pattern="^(all|requested|approved|processing|completed|rejected)$"), pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(Refund)
    if status != "all":
        stmt = stmt.where(Refund.status == status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Refund.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_([r.user_id for r in rows] or [uuid.uuid4()]))).unique()}
    items = [payments.refund_dict(r) | {"customer": users[r.user_id].profile.full_name if r.user_id in users and users[r.user_id].profile else "", "order_total": float(r.order.total), "payment_method": r.order.payment_method} for r in rows]
    counts = dict(db.execute(select(Refund.status, func.count()).group_by(Refund.status)).all())
    return {**page_response(items, total, pager.page, pager.size), "status_counts": {k: counts.get(k, 0) for k in ("requested", "approved", "processing", "completed", "rejected")}}


class RefundApproveIn(BaseModel):
    amount: float | None = Field(None, gt=0, le=100000)
    destination: Literal["source", "wallet"] = "source"
    note: ShortText | None = Field(None, max_length=300)


def _refund(db: Session, rid: str) -> Refund:
    rf = db.get(Refund, parse_uuid(rid, "refund"))
    if not rf:
        raise not_found("Refund not found.", "refund_not_found")
    return rf


@router.post("/refunds/{refund_id}/approve")
def approve_refund(refund_id: str, body: RefundApproveIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    rf = _refund(db, refund_id)
    if rf.status != "requested":
        raise conflict("refund_closed", "This refund was already processed.")
    order = rf.order
    if body.amount is not None:
        amt = q2(Decimal(str(body.amount)))
        if amt > order.total:
            raise bad_request("amount_too_high", "Refund can't exceed the order total.")
        rf.amount = amt
    done = db.scalar(select(func.coalesce(func.sum(Refund.amount), 0)).where(Refund.order_id == order.id, Refund.status.in_(("completed", "processing", "approved")), Refund.id != rf.id)) or 0
    if Decimal(str(done)) + rf.amount > order.total:
        raise conflict("over_refund", "Total refunds for this order would exceed what the customer paid.")
    rf.status, rf.destination, rf.admin_note, rf.processed_by = "approved", body.destination, body.note, admin.id
    payments.execute_refund(db, rf, complete_now=app_settings.demo_mode)
    audit(db, admin, "refund.approve", "refund", str(rf.id), {"amount": float(rf.amount), "destination": body.destination})
    db.commit()
    db.refresh(rf)
    return {"refund": payments.refund_dict(rf)}


class RefundRejectIn(BaseModel):
    note: ShortText = Field(min_length=3, max_length=300)


@router.post("/refunds/{refund_id}/reject")
def reject_refund(refund_id: str, body: RefundRejectIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    rf = _refund(db, refund_id)
    if rf.status != "requested":
        raise conflict("refund_closed", "This refund was already processed.")
    rf.status, rf.admin_note, rf.processed_by = "rejected", body.note, admin.id
    notify(db, rf.user_id, "refund", "Refund request declined", f"Order {rf.order.order_number}: {body.note}", {"order_id": str(rf.order_id)})
    audit(db, admin, "refund.reject", "refund", str(rf.id), {"note": body.note})
    db.commit()
    return {"refund": payments.refund_dict(rf)}


@router.post("/refunds/{refund_id}/complete")
def complete_refund(refund_id: str, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Mark a gateway refund that's still processing as completed (e.g. after the bank confirms)."""
    rf = _refund(db, refund_id)
    if rf.status != "processing":
        raise conflict("not_processing", "Only refunds in processing can be completed.")
    rf.status, rf.completed_at = "completed", utcnow()
    pay = db.get(Payment, rf.payment_id) if rf.payment_id else None
    if pay:
        total = sum((r.amount for r in db.scalars(select(Refund).where(Refund.payment_id == pay.id, Refund.status == "completed"))), Decimal("0"))
        pay.status = "refunded" if total >= pay.amount else "partially_refunded"
        rf.order.payment_status = "refunded" if pay.status == "refunded" else "partially_refunded"
    notify(db, rf.user_id, "refund", "Refund completed", f"₹{rf.amount} for order {rf.order.order_number} has reached you.", {"order_id": str(rf.order_id)})
    audit(db, admin, "refund.complete", "refund", str(rf.id))
    db.commit()
    return {"refund": payments.refund_dict(rf)}


class ManualRefundIn(BaseModel):
    amount: float = Field(gt=0, le=100000)
    reason: ShortText = Field(min_length=3, max_length=300)
    destination: Literal["source", "wallet"] = "wallet"


@router.post("/orders/{order_id}/refund", status_code=201)
def manual_refund(order_id: str, body: ManualRefundIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    o = _order(db, order_id)
    if o.payment_status not in ("paid", "partially_refunded"):
        raise conflict("not_paid", "Only paid orders can be refunded.")
    amt = q2(Decimal(str(body.amount)))
    done = db.scalar(select(func.coalesce(func.sum(Refund.amount), 0)).where(Refund.order_id == o.id, Refund.status.in_(("completed", "processing", "approved", "requested")))) or 0
    if Decimal(str(done)) + amt > o.total:
        raise conflict("over_refund", "Total refunds would exceed the order total.")
    rf = payments.create_refund(db, o, amt, body.reason, status="approved", destination=body.destination)
    rf.processed_by = admin.id
    payments.execute_refund(db, rf, complete_now=app_settings.demo_mode)
    audit(db, admin, "refund.manual", "order", str(o.id), {"amount": float(amt), "reason": body.reason})
    db.commit()
    db.refresh(rf)
    return {"refund": payments.refund_dict(rf)}


# =============================================================================================== payouts
def _payout_row(db: Session, p: PayoutRequest) -> dict:
    dp = db.get(DeliveryPartner, p.partner_id)
    return {"id": str(p.id), "partner_id": str(p.partner_id), "partner": dp.user.profile.full_name if dp and dp.user.profile else "", "amount": float(p.amount), "destination": p.destination, "status": p.status, "note": p.note, "created_at": p.created_at.isoformat(), "processed_at": p.processed_at.isoformat() if p.processed_at else None}


@router.get("/payouts")
def list_payouts(status: str = Query("all", pattern="^(all|requested|processing|paid|rejected)$"), pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(PayoutRequest)
    if status != "all":
        stmt = stmt.where(PayoutRequest.status == status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(PayoutRequest.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).all()
    return page_response([_payout_row(db, p) for p in rows], total, pager.page, pager.size)


class PayoutStatusIn(BaseModel):
    status: Literal["processing", "paid", "rejected"]
    note: ShortText | None = Field(None, max_length=200)


@router.post("/payouts/{payout_id}/status")
def set_payout(payout_id: str, body: PayoutStatusIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    p = db.get(PayoutRequest, parse_uuid(payout_id, "payout"))
    if not p:
        raise not_found("Payout not found.", "payout_not_found")
    if p.status in ("paid", "rejected"):
        raise conflict("payout_closed", "This payout is already closed.")
    dp = db.get(DeliveryPartner, p.partner_id)
    if body.status == "rejected":
        if not body.note:
            raise bad_request("note_required", "Add a reason for the partner.")
        dp.wallet_balance += p.amount  # give the money back
    p.status, p.note = body.status, body.note
    if body.status in ("paid", "rejected"):
        p.processed_at = utcnow()
    notify(db, dp.user_id, "payout", {"processing": "Payout is processing", "paid": "Payout sent 💸", "rejected": "Payout rejected"}[body.status], f"₹{p.amount} · {p.destination}" + (f" · {body.note}" if body.note else ""), None, external=body.status == "paid")
    audit(db, admin, f"payout.{body.status}", "payout", str(p.id), {"amount": float(p.amount)})
    db.commit()
    return {"payout": _payout_row(db, p)}


# =============================================================================================== coupons & offers (platform level)
@router.get("/coupons")
def list_coupons(scope: str = Query("all", pattern="^(all|platform|restaurant)$"), pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(Coupon).where(Coupon.assigned_user_id.is_(None))
    if scope == "platform":
        stmt = stmt.where(Coupon.restaurant_id.is_(None))
    elif scope == "restaurant":
        stmt = stmt.where(Coupon.restaurant_id.is_not(None))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Coupon.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).all()
    names = {r.id: r.name for r in db.scalars(select(Restaurant).where(Restaurant.id.in_([c.restaurant_id for c in rows if c.restaurant_id] or [uuid.uuid4()])))}
    return page_response([_coupon(c) | {"restaurant": names.get(c.restaurant_id)} for c in rows], total, pager.page, pager.size)


@router.post("/coupons", status_code=201)
def create_coupon(body: CouponIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    code = body.code.upper()
    if db.scalar(select(Coupon.id).where(Coupon.code == code)):
        raise conflict("coupon_code_taken", "This coupon code is already in use.")
    c = Coupon(code=code, kind=body.kind, created_by=admin.id)
    _fill_coupon(c, body)
    db.add(c)
    audit(db, admin, "coupon.create", "coupon", code)
    db.commit()
    clear_caches()
    return {"coupon": _coupon(c)}


def _coupon_obj(db: Session, cid: str) -> Coupon:
    c = db.get(Coupon, parse_uuid(cid, "coupon"))
    if not c:
        raise not_found("Coupon not found.", "coupon_not_found")
    return c


@router.put("/coupons/{coupon_id}")
def update_coupon(coupon_id: str, body: CouponIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    c = _coupon_obj(db, coupon_id)
    if body.code.upper() != c.code:
        raise bad_request("code_immutable", "A coupon's code can't be changed.")
    _fill_coupon(c, body)
    audit(db, admin, "coupon.update", "coupon", c.code)
    db.commit()
    clear_caches()
    return {"coupon": _coupon(c)}


class ToggleIn(BaseModel):
    is_active: bool


@router.patch("/coupons/{coupon_id}/active")
def toggle_coupon(coupon_id: str, body: ToggleIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    c = _coupon_obj(db, coupon_id)
    c.is_active = body.is_active
    audit(db, admin, "coupon.toggle", "coupon", c.code, {"active": body.is_active})
    db.commit()
    clear_caches()
    return {"coupon": _coupon(c)}


@router.delete("/coupons/{coupon_id}")
def delete_coupon(coupon_id: str, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    c = _coupon_obj(db, coupon_id)
    used = db.scalar(select(func.count()).select_from(CouponUsage).where(CouponUsage.coupon_id == c.id))
    if used:
        c.is_active = False
    else:
        db.delete(c)
    audit(db, admin, "coupon.delete", "coupon", c.code, {"archived": bool(used)})
    db.commit()
    clear_caches()
    return {"ok": True, "archived": bool(used)}


class AdminOfferIn(OfferIn):
    restaurant_id: uuid.UUID | None = None
    funded_by: Literal["platform", "restaurant"] = "platform"


@router.get("/offers")
def list_offers(pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(Offer)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Offer.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).all()
    names = {r.id: r.name for r in db.scalars(select(Restaurant).where(Restaurant.id.in_([o.restaurant_id for o in rows if o.restaurant_id] or [uuid.uuid4()])))}
    return page_response([_offer(o) | {"restaurant": names.get(o.restaurant_id), "restaurant_id": str(o.restaurant_id) if o.restaurant_id else None} for o in rows], total, pager.page, pager.size)


def _fill_admin_offer(db: Session, o: Offer, b: AdminOfferIn) -> None:
    if b.restaurant_id and not db.get(Restaurant, b.restaurant_id):
        raise bad_request("invalid_restaurant", "Restaurant not found.")
    if b.item_ids:
        q = select(FoodItem.id).where(FoodItem.id.in_(b.item_ids))
        if b.restaurant_id:
            q = q.where(FoodItem.restaurant_id == b.restaurant_id)
        if len(set(db.scalars(q))) != len(set(b.item_ids)):
            raise bad_request("invalid_items", "Some selected dishes don't exist" + (" at this restaurant." if b.restaurant_id else "."))
    o.restaurant_id = b.restaurant_id
    o.title, o.description, o.kind = b.title, b.description, b.kind
    o.value, o.min_order = Decimal(str(b.value)), Decimal(str(b.min_order))
    o.max_discount = Decimal(str(b.max_discount)) if b.max_discount else None
    o.buy_qty, o.get_qty, o.item_ids = b.buy_qty, b.get_qty, [str(i) for i in b.item_ids]
    o.time_from, o.time_to = (b.time_from, b.time_to) if b.kind == "time_based" else (None, None)
    o.starts_at, o.expires_at, o.is_active, o.funded_by = b.starts_at, b.expires_at, b.is_active, b.funded_by


@router.post("/offers", status_code=201)
def create_offer(body: AdminOfferIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    o = Offer(title=body.title, kind=body.kind, created_by=admin.id)
    _fill_admin_offer(db, o, body)
    db.add(o)
    audit(db, admin, "offer.create", "offer", body.title)
    db.commit()
    clear_caches()
    return {"offer": _offer(o)}


def _offer_obj(db: Session, oid: str) -> Offer:
    o = db.get(Offer, parse_uuid(oid, "offer"))
    if not o:
        raise not_found("Offer not found.", "offer_not_found")
    return o


@router.put("/offers/{offer_id}")
def update_offer(offer_id: str, body: AdminOfferIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    o = _offer_obj(db, offer_id)
    _fill_admin_offer(db, o, body)
    audit(db, admin, "offer.update", "offer", str(o.id))
    db.commit()
    clear_caches()
    return {"offer": _offer(o)}


@router.patch("/offers/{offer_id}/active")
def toggle_offer(offer_id: str, body: ToggleIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    o = _offer_obj(db, offer_id)
    o.is_active = body.is_active
    audit(db, admin, "offer.toggle", "offer", str(o.id), {"active": body.is_active})
    db.commit()
    clear_caches()
    return {"offer": _offer(o)}


@router.delete("/offers/{offer_id}")
def delete_offer(offer_id: str, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    o = _offer_obj(db, offer_id)
    audit(db, admin, "offer.delete", "offer", str(o.id), {"title": o.title})
    db.delete(o)
    db.commit()
    clear_caches()
    return {"ok": True}


# =============================================================================================== reviews moderation
@router.get("/reviews")
def list_reviews(status: str = Query("all", pattern="^(all|published|flagged|hidden)$"), rating: int | None = Query(None, ge=1, le=5), pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(Review)
    if status != "all":
        stmt = stmt.where(Review.status == status)
    if rating:
        stmt = stmt.where(Review.rating_overall == rating)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Review.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    rn = {r.id: r.name for r in db.scalars(select(Restaurant).where(Restaurant.id.in_([x.restaurant_id for x in rows] or [uuid.uuid4()])))}
    counts = dict(db.execute(select(Review.status, func.count()).group_by(Review.status)).all())
    items = [review_dict(r) | {"restaurant_name": rn.get(r.restaurant_id), "moderation_note": r.moderation_note, "customer_email": r.customer.email} for r in rows]
    return {**page_response(items, total, pager.page, pager.size), "status_counts": {k: counts.get(k, 0) for k in ("published", "flagged", "hidden")}}


class ModerateIn(BaseModel):
    status: Literal["published", "flagged", "hidden"]
    note: ShortText | None = Field(None, max_length=300)


@router.post("/reviews/{review_id}/moderate")
def moderate_review(review_id: str, body: ModerateIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    rv = db.get(Review, parse_uuid(review_id, "review"))
    if not rv:
        raise not_found("Review not found.", "review_not_found")
    if body.status == "hidden" and not body.note:
        raise bad_request("note_required", "Add a moderation note explaining why the review is hidden.")
    old = rv.status
    rv.status, rv.moderation_note, rv.moderated_by = body.status, body.note, admin.id
    db.flush()
    recompute_restaurant_rating(db, rv.restaurant_id)
    audit(db, admin, f"review.{body.status}", "review", str(rv.id), {"from": old, "note": body.note})
    db.commit()
    clear_caches()
    return {"review": review_dict(rv)}


# =============================================================================================== support & disputes
DISPUTE_CATEGORIES = ("order_issue", "missing_item", "wrong_item", "late_delivery", "refund_request", "payment_issue", "restaurant_issue", "delivery_partner_issue")


def _ticket_list(db: Session, stmt, pager: Pager) -> dict:
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(SupportTicket.updated_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    items = []
    for t in rows:
        d = support.ticket_dict(t)
        if t.order_id:
            o = db.get(Order, t.order_id)
            d["order"] = {"id": str(o.id), "number": o.order_number, "total": float(o.total), "status": o.status, "payment_status": o.payment_status, "restaurant": o.restaurant.name} if o else None
        items.append(d)
    return page_response(items, total, pager.page, pager.size)


@router.get("/support/tickets")
def list_tickets(status: str = Query("all", pattern="^(all|open|in_progress|resolved|closed|active)$"), priority: str | None = Query(None, pattern="^(low|normal|high|urgent)$"), category: str | None = Query(None, max_length=24), role: str | None = Query(None, pattern="^(customer|restaurant|delivery)$"), pager: Pager = Depends(), db: Session = Depends(get_db)):
    stmt = select(SupportTicket)
    if status == "active":
        stmt = stmt.where(SupportTicket.status.in_(("open", "in_progress")))
    elif status != "all":
        stmt = stmt.where(SupportTicket.status == status)
    if priority:
        stmt = stmt.where(SupportTicket.priority == priority)
    if category:
        stmt = stmt.where(SupportTicket.category == category)
    if role:
        stmt = stmt.join(User, User.id == SupportTicket.user_id).join(Role, Role.id == User.role_id).where(Role.name == role)
    out = _ticket_list(db, stmt, pager)
    out["status_counts"] = dict(db.execute(select(SupportTicket.status, func.count()).group_by(SupportTicket.status)).all())
    return out


@router.get("/disputes")
def disputes(pager: Pager = Depends(), db: Session = Depends(get_db)):
    """Order-related complaints that are still open — the queue a support agent works through."""
    stmt = select(SupportTicket).where(SupportTicket.category.in_(DISPUTE_CATEGORIES), SupportTicket.status.in_(("open", "in_progress")))
    return _ticket_list(db, stmt, pager)


def _ticket(db: Session, tid: str) -> SupportTicket:
    t = db.get(SupportTicket, parse_uuid(tid, "ticket"))
    if not t:
        raise not_found("Ticket not found.", "ticket_not_found")
    return t


@router.get("/support/tickets/{ticket_id}")
def ticket_detail(ticket_id: str, db: Session = Depends(get_db)):
    t = _ticket(db, ticket_id)
    d = support.ticket_dict(t, detail=True)
    if t.order_id:
        d["order"] = order_svc.order_dict(db, db.get(Order, t.order_id), "admin")
        d["refunds"] = [payments.refund_dict(r) for r in db.scalars(select(Refund).where(Refund.order_id == t.order_id))]
    return {"ticket": d}


class TicketReplyIn(BaseModel):
    body: ShortText = Field(min_length=1, max_length=2000)


@router.post("/support/tickets/{ticket_id}/reply", status_code=201)
def ticket_reply(ticket_id: str, body: TicketReplyIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    t = _ticket(db, ticket_id)
    db.add(SupportMessage(ticket_id=t.id, sender_id=admin.id, sender_role="admin", body=body.body))
    if t.status == "open":
        t.status = "in_progress"
    t.assigned_to = t.assigned_to or admin.id
    t.updated_at = utcnow()
    notify(db, t.user_id, "support", f"Reply on {t.ticket_no}", body.body[:140], {"ticket_id": str(t.id)})
    db.commit()
    db.refresh(t)
    return {"ticket": support.ticket_dict(t, detail=True)}


class TicketUpdateIn(BaseModel):
    status: Literal["open", "in_progress", "resolved", "closed"] | None = None
    priority: Literal["low", "normal", "high", "urgent"] | None = None
    resolution: ShortText | None = Field(None, max_length=500)


@router.patch("/support/tickets/{ticket_id}")
def ticket_update(ticket_id: str, body: TicketUpdateIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    t = _ticket(db, ticket_id)
    if body.status in ("resolved", "closed") and not (body.resolution or t.resolution):
        raise bad_request("resolution_required", "Add a short resolution note before closing the ticket.")
    if body.priority:
        t.priority = body.priority
    if body.resolution:
        t.resolution = body.resolution
    if body.status and body.status != t.status:
        t.status = body.status
        t.resolved_at = utcnow() if body.status in ("resolved", "closed") else None
        notify(db, t.user_id, "support", f"Ticket {t.ticket_no} is {body.status.replace('_', ' ')}", t.resolution or t.subject, {"ticket_id": str(t.id)}, external=body.status == "resolved")
    t.assigned_to = t.assigned_to or admin.id
    audit(db, admin, "ticket.update", "ticket", t.ticket_no, body.model_dump(exclude_none=True))
    db.commit()
    db.refresh(t)
    return {"ticket": support.ticket_dict(t, detail=True)}


# =============================================================================================== FoodCoins & challenges
@router.get("/foodcoins")
def foodcoins_overview(pager: Pager = Depends(), db: Session = Depends(get_db)):
    earned = db.scalar(select(func.coalesce(func.sum(FoodcoinsTransaction.amount), 0)).where(FoodcoinsTransaction.amount > 0)) or 0
    spent = db.scalar(select(func.coalesce(func.sum(-FoodcoinsTransaction.amount), 0)).where(FoodcoinsTransaction.amount < 0)) or 0
    outstanding = db.scalar(select(func.coalesce(func.sum(FoodcoinsWallet.balance), 0))) or 0
    cfg = platform.get_group(db, "foodcoins")
    by_reason = db.execute(select(FoodcoinsTransaction.reason, func.coalesce(func.sum(FoodcoinsTransaction.amount), 0)).where(FoodcoinsTransaction.amount > 0).group_by(FoodcoinsTransaction.reason)).all()
    stmt = select(FoodcoinsTransaction)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(FoodcoinsTransaction.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).all()
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_([r.user_id for r in rows] or [uuid.uuid4()]))).unique()}
    tx = [{"id": str(r.id), "user": users[r.user_id].profile.full_name if r.user_id in users and users[r.user_id].profile else "", "email": users[r.user_id].email if r.user_id in users else "", "amount": r.amount, "kind": r.kind, "reason": r.reason, "description": r.description, "balance_after": r.balance_after, "created_at": r.created_at.isoformat()} for r in rows]
    coin_inr = float(cfg["coin_value_inr"])
    return {
        **page_response(tx, total, pager.page, pager.size),
        "summary": {"issued": int(earned), "redeemed": int(spent), "outstanding": int(outstanding), "outstanding_liability_inr": round(int(outstanding) * coin_inr, 2), "coin_value_inr": coin_inr, "by_reason": {r: int(v) for r, v in by_reason}},
        "config": cfg,
    }


def _challenge(c: Challenge) -> dict:
    return {"id": str(c.id), "slug": c.slug, "title": c.title, "description": c.description, "kind": c.kind, "target": c.target, "reward_coins": c.reward_coins, "reward_badge": c.reward_badge, "reward_coupon": c.reward_coupon, "icon": c.icon, "is_active": c.is_active, "sort_order": c.sort_order}


class ChallengeIn(BaseModel):
    title: ShortText = Field(min_length=3, max_length=120)
    description: ShortText = Field("", max_length=300)
    kind: Literal["new_cuisines", "healthy_orders", "local_restaurants", "orders", "group_orders", "reviews"]
    target: int = Field(ge=1, le=100)
    reward_coins: int = Field(0, ge=0, le=5000)
    reward_badge: ShortText | None = Field(None, max_length=60)
    reward_coupon_value: float | None = Field(None, gt=0, le=1000)
    reward_coupon_min_order: float = Field(0, ge=0, le=5000)
    icon: str = Field("🏅", max_length=8)
    is_active: bool = True


def _fill_challenge(c: Challenge, b: ChallengeIn) -> None:
    c.title, c.description, c.kind, c.target = b.title, b.description, b.kind, b.target
    c.reward_coins, c.reward_badge, c.icon, c.is_active = b.reward_coins, b.reward_badge, b.icon, b.is_active
    c.reward_coupon = {"kind": "flat", "value": b.reward_coupon_value, "min_order": b.reward_coupon_min_order} if b.reward_coupon_value else None


@router.get("/challenges")
def list_challenges(db: Session = Depends(get_db)):
    from app.services import engagement

    engagement.ensure_challenges(db)
    db.commit()
    return {"items": [_challenge(c) for c in db.scalars(select(Challenge).order_by(Challenge.sort_order, Challenge.title))]}


@router.post("/challenges", status_code=201)
def create_challenge(body: ChallengeIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    from app.core.sanitize import slugify

    slug = slugify(body.title)[:50]
    if db.scalar(select(Challenge.id).where(Challenge.slug == slug)):
        slug = f"{slug}-{uuid.uuid4().hex[:4]}"
    c = Challenge(slug=slug, title=body.title, kind=body.kind, target=body.target, sort_order=(db.scalar(select(func.max(Challenge.sort_order))) or 0) + 1)
    _fill_challenge(c, body)
    db.add(c)
    audit(db, admin, "challenge.create", "challenge", slug)
    db.commit()
    return {"challenge": _challenge(c)}


@router.put("/challenges/{challenge_id}")
def update_challenge(challenge_id: str, body: ChallengeIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    c = db.get(Challenge, parse_uuid(challenge_id, "challenge"))
    if not c:
        raise not_found("Challenge not found.", "challenge_not_found")
    _fill_challenge(c, body)
    audit(db, admin, "challenge.update", "challenge", c.slug)
    db.commit()
    return {"challenge": _challenge(c)}


# =============================================================================================== settings, broadcast, audit
@router.get("/settings")
def get_settings(db: Session = Depends(get_db)):
    return {"settings": platform.get_all(db), "demo_mode": app_settings.demo_mode, "integrations": {"payments": payments.settings_provider_name(), "auth": app_settings.auth_provider, "maps": app_settings.maps_provider, "storage": app_settings.storage_provider, "ai": "gemini" if app_settings.gemini_api_key else "demo"}}


@router.put("/settings/{group}")
def put_settings(group: Literal["fees", "tax", "commission", "foodcoins", "delivery", "platform"], body: dict, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    if not body:
        raise bad_request("empty", "Nothing to update.")
    for k, v in body.items():
        default = platform.DEFAULTS[group].get(k)
        if default is None:
            raise bad_request("unknown_setting", f"Unknown setting “{k}”.")
        if isinstance(default, (int, float)) and not isinstance(default, bool):
            if isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0:
                raise bad_request("invalid_value", f"“{k}” must be a non-negative number.")
    old = platform.get_group(db, group)
    new = platform.set_group(db, group, body, admin.id)
    audit(db, admin, "settings.update", "settings", group, {"changed": {k: [old.get(k), new.get(k)] for k in body if old.get(k) != new.get(k)}})
    db.commit()
    clear_caches()
    return {"group": group, "values": new}


class BroadcastIn(BaseModel):
    audience: Literal["customers", "restaurants", "delivery", "all"]
    title: ShortText = Field(min_length=3, max_length=140)
    body: ShortText = Field(min_length=3, max_length=400)


@router.post("/broadcast", status_code=201)
def broadcast(body: BroadcastIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    roles = {"customers": ["customer"], "restaurants": ["restaurant"], "delivery": ["delivery"], "all": ["customer", "restaurant", "delivery"]}[body.audience]
    ids = list(db.scalars(select(User.id).join(Role, Role.id == User.role_id).where(Role.name.in_(roles), User.is_active.is_(True))))
    for uid in ids:
        db.add(Notification(user_id=uid, type="announcement", title=body.title, body=body.body))
        publish_after_commit(db, f"user:{uid}", {"type": "notification", "title": body.title})
    audit(db, admin, "broadcast", "notification", body.audience, {"title": body.title, "recipients": len(ids)})
    db.commit()
    return {"recipients": len(ids)}


@router.get("/audit")
def audit_log(pager: Pager = Depends(), db: Session = Depends(get_db)):
    total = db.scalar(select(func.count()).select_from(AdminAction)) or 0
    rows = db.scalars(select(AdminAction).order_by(AdminAction.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).all()
    admins = {u.id: u for u in db.scalars(select(User).where(User.id.in_([r.admin_id for r in rows if r.admin_id] or [uuid.uuid4()]))).unique()}
    return page_response([{"id": str(r.id), "admin": admins[r.admin_id].profile.full_name if r.admin_id in admins and admins[r.admin_id].profile else "—", "action": r.action, "entity_type": r.entity_type, "entity_id": r.entity_id, "details": r.details, "created_at": r.created_at.isoformat()} for r in rows], total, pager.page, pager.size)
