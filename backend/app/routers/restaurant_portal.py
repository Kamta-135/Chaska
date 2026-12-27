"""Restaurant portal: profile & settings, live order board, reviews, customers, analytics, staff, documents."""
from __future__ import annotations

import uuid
from collections import defaultdict
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import RestaurantContext, get_approved_ctx, get_manager_ctx, get_restaurant_ctx
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.realtime import publish_after_commit
from app.core.sanitize import ShortText, normalize_phone
from app.db.base import get_db, utcnow
from app.models import FoodItem, Order, OrderItem, Restaurant, RestaurantDocument, RestaurantStaff, Review, User
from app.routers.common import Pager, page_response, parse_uuid
from app.routers.public import clear_caches, review_dict
from app.services import accounts, analytics, catalog, storage, support
from app.services import orders as order_svc
from app.services.notifications import notify
from app.services.orders import Actor

router = APIRouter(prefix="/restaurant-portal", tags=["restaurant-portal"])

BOARD = {
    "new": ("placed",),
    "preparing": ("accepted", "preparing"),
    "ready": ("ready",),
    "on_the_way": ("picked_up", "near_you"),
    "completed": ("delivered",),
    "cancelled": ("cancelled", "rejected"),
}
DELAY_REASONS = ("Kitchen is busy", "Ingredient delay", "Traffic delay", "High order volume", "Waiting for delivery partner")
IMG_RE = r"^(/media/|https://)[^\s\"'<>]{1,480}$"


def owner_only(ctx: RestaurantContext = Depends(get_restaurant_ctx)) -> RestaurantContext:
    if ctx.staff_role != "owner":
        raise forbidden("Only the restaurant owner can do that.", "owner_only")
    return ctx


# --------------------------------------------------------------------------- profile & settings
def restaurant_admin_dict(r: Restaurant, *, include_private: bool) -> dict:
    d = catalog.restaurant_dict(r, detail=True)
    d.update(
        {
            "owner_name": r.owner_name,
            "email": r.email,
            "state": r.state,
            "status": r.status,
            "status_note": r.status_note,
            "is_paused": r.is_paused,
            "pause_reason": r.pause_reason,
            "delivery_radius_km": r.delivery_radius_km,
            "commission_pct": float(r.commission_pct),
            "packaging_charge": float(r.packaging_charge),
            "auto_accept": r.auto_accept,
        }
    )
    if include_private:
        mask = lambda v, k=4: ("•" * max(0, len(v) - k) + v[-k:]) if v else None  # noqa: E731
        d.update({"fssai_no": r.fssai_no, "gst_no": r.gst_no, "pan_no": mask(r.pan_no), "bank_account_masked": mask(r.bank_account_no), "bank_ifsc": r.bank_ifsc, "bank_holder": r.bank_holder})
    return d


@router.get("/me")
def me(ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    r = ctx.restaurant
    counts = dict(db.execute(select(Order.status, func.count()).where(Order.restaurant_id == r.id, Order.status.in_(("placed", "accepted", "preparing", "ready"))).group_by(Order.status)).all())
    docs = db.scalars(select(RestaurantDocument).where(RestaurantDocument.restaurant_id == r.id)).all()
    return {
        "restaurant": restaurant_admin_dict(r, include_private=ctx.can_manage),
        "staff_role": ctx.staff_role,
        "user": accounts.user_dict(db, ctx.user),
        "counts": {"new": counts.get("placed", 0), "preparing": counts.get("accepted", 0) + counts.get("preparing", 0), "ready": counts.get("ready", 0)},
        "documents": [_doc(d) for d in docs],
        "onboarding": {
            "profile_complete": bool(r.description and r.address_line and r.cuisines),
            "documents_uploaded": bool(docs),
            "menu_ready": (db.scalar(select(func.count()).select_from(FoodItem).where(FoodItem.restaurant_id == r.id)) or 0) > 0,
        },
    }


class ProfileIn(BaseModel):
    name: ShortText | None = Field(None, min_length=2, max_length=140)
    description: ShortText | None = Field(None, max_length=1200)
    owner_name: ShortText | None = Field(None, max_length=120)
    phone: str | None = None
    email: str | None = Field(None, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=254)
    cuisines: list[ShortText] | None = Field(None, max_length=8)
    tags: list[str] | None = Field(None, max_length=12)
    emoji: str | None = Field(None, max_length=8)
    cover_image: str | None = Field(None, pattern=IMG_RE)
    logo_url: str | None = Field(None, pattern=IMG_RE)
    address_line: ShortText | None = Field(None, max_length=250)
    area: ShortText | None = Field(None, max_length=100)
    city: ShortText | None = Field(None, max_length=100)
    pincode: str | None = Field(None, pattern=r"^\d{6}$")
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)
    price_for_two: int | None = Field(None, ge=50, le=10000)
    is_veg_only: bool | None = None
    prep_time_min: int | None = Field(None, ge=5, le=120)
    delivery_radius_km: float | None = Field(None, ge=1, le=25)
    min_order: float | None = Field(None, ge=0, le=5000)
    packaging_charge: float | None = Field(None, ge=0, le=200)
    auto_accept: bool | None = None
    opens_at: str | None = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    closes_at: str | None = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    # compliance / payout
    fssai_no: str | None = Field(None, pattern=r"^\d{14}$")
    gst_no: str | None = Field(None, pattern=r"^[0-9A-Z]{15}$")
    pan_no: str | None = Field(None, pattern=r"^[A-Z]{5}\d{4}[A-Z]$")
    bank_account_no: str | None = Field(None, pattern=r"^\d{9,18}$")
    bank_ifsc: str | None = Field(None, pattern=r"^[A-Za-z]{4}0[A-Za-z0-9]{6}$")
    bank_holder: ShortText | None = Field(None, max_length=120)

    @field_validator("tags")
    @classmethod
    def _tags(cls, v):
        return [t.strip().lower().replace(" ", "_")[:24] for t in v if t.strip()] if v else v


@router.put("/profile")
def update_profile(body: ProfileIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    r = ctx.restaurant
    nullable = {"phone", "email", "cover_image", "logo_url", "pincode", "fssai_no", "gst_no", "pan_no", "bank_account_no", "bank_ifsc", "bank_holder"}
    data = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None or k in nullable}
    if "phone" in data:
        ph = normalize_phone(data["phone"]) if data["phone"] else None
        if data["phone"] and not ph:
            raise bad_request("invalid_phone", "Enter a valid 10-digit phone number.")
        data["phone"] = ph
    for k in ("bank_ifsc",):
        if data.get(k):
            data[k] = data[k].upper()
    for k in ("min_order", "packaging_charge"):
        if k in data and data[k] is not None:
            data[k] = Decimal(str(data[k]))
    if "cuisines" in data and data["cuisines"] is not None:
        data["cuisines"] = [c.strip() for c in data["cuisines"] if c.strip()]
    if data.get("is_veg_only"):
        bad = db.scalar(select(func.count()).select_from(FoodItem).where(FoodItem.restaurant_id == r.id, FoodItem.diet.in_(("non_veg", "egg"))))
        if bad:
            raise conflict("has_non_veg", "Remove or convert your non-veg and egg dishes before marking the restaurant vegetarian-only.")
    for k, v in data.items():
        setattr(r, k, v)
    db.commit()
    clear_caches()
    return {"restaurant": restaurant_admin_dict(r, include_private=True)}


class AvailabilityIn(BaseModel):
    is_paused: bool
    reason: ShortText | None = Field(None, max_length=200)


@router.post("/availability")
def set_availability(body: AvailabilityIn, ctx: RestaurantContext = Depends(get_approved_ctx), db: Session = Depends(get_db)):
    r = ctx.restaurant
    r.is_paused = body.is_paused
    r.pause_reason = body.reason if body.is_paused else None
    db.commit()
    clear_caches()
    return {"restaurant": restaurant_admin_dict(r, include_private=False)}


# --------------------------------------------------------------------------- orders
def _own_order(db: Session, ctx: RestaurantContext, order_id: str) -> Order:
    o = db.get(Order, parse_uuid(order_id, "order"))
    if not o or o.restaurant_id != ctx.restaurant.id or o.status == "pending_payment":
        raise not_found("We couldn't find that order.", "order_not_found")
    return o


@router.get("/orders")
def list_orders(board: str = Query("all", pattern="^(all|new|preparing|ready|on_the_way|completed|cancelled|active)$"), q: str | None = Query(None, max_length=40), pager: Pager = Depends(), ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    stmt = select(Order).where(Order.restaurant_id == ctx.restaurant.id, Order.status != "pending_payment")
    if board == "active":
        stmt = stmt.where(Order.status.in_(order_svc.ACTIVE))
    elif board != "all":
        stmt = stmt.where(Order.status.in_(BOARD[board]))
    if q:
        stmt = stmt.where(Order.order_number.ilike(f"%{q.strip()}%"))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    order_by = Order.placed_at.asc() if board in ("new", "preparing", "ready", "active") else Order.created_at.desc()
    rows = db.scalars(stmt.order_by(order_by).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    counts = dict(db.execute(select(Order.status, func.count()).where(Order.restaurant_id == ctx.restaurant.id, Order.status.in_(("placed", "accepted", "preparing", "ready", "picked_up", "near_you"))).group_by(Order.status)).all())
    return {
        **page_response([order_svc.order_dict(db, o, "restaurant") for o in rows], total, pager.page, pager.size),
        "counts": {k: sum(counts.get(s, 0) for s in v) for k, v in BOARD.items() if k not in ("completed", "cancelled")},
    }


@router.get("/orders/{order_id}")
def get_order(order_id: str, ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    return {"order": order_svc.order_dict(db, _own_order(db, ctx, order_id), "restaurant")}


class AcceptIn(BaseModel):
    prep_time_min: int | None = Field(None, ge=5, le=90)


@router.post("/orders/{order_id}/accept")
def accept_order(order_id: str, body: AcceptIn | None = None, ctx: RestaurantContext = Depends(get_approved_ctx), db: Session = Depends(get_db)):
    o = _own_order(db, ctx, order_id)
    order_svc.transition(db, o, "accepted", Actor("restaurant", ctx.user.id), note="Accepted by restaurant")
    if body and body.prep_time_min and body.prep_time_min != o.prep_time_min:
        diff = body.prep_time_min - o.prep_time_min
        o.prep_time_min = body.prep_time_min
        if diff > 0:
            order_svc.add_eta_delay(db, o, diff, "Kitchen is busy")
    db.commit()
    db.refresh(o)
    return {"order": order_svc.order_dict(db, o, "restaurant")}


class RejectIn(BaseModel):
    reason: ShortText = Field(min_length=3, max_length=200)


@router.post("/orders/{order_id}/reject")
def reject_order(order_id: str, body: RejectIn, ctx: RestaurantContext = Depends(get_approved_ctx), db: Session = Depends(get_db)):
    o = _own_order(db, ctx, order_id)
    order_svc.transition(db, o, "rejected", Actor("restaurant", ctx.user.id), note="Rejected by restaurant", reason=body.reason)
    db.commit()
    db.refresh(o)
    return {"order": order_svc.order_dict(db, o, "restaurant")}


class StatusIn(BaseModel):
    status: Literal["preparing", "ready", "cancelled"]
    reason: ShortText | None = Field(None, max_length=200)


@router.post("/orders/{order_id}/status")
def update_status(order_id: str, body: StatusIn, ctx: RestaurantContext = Depends(get_approved_ctx), db: Session = Depends(get_db)):
    o = _own_order(db, ctx, order_id)
    if body.status == "cancelled":
        if not body.reason:
            raise bad_request("reason_required", "Tell the customer why the order is being cancelled.")
        if ctx.staff_role == "kitchen":
            raise forbidden("Ask a manager to cancel an order.", "staff_forbidden")
    order_svc.transition(db, o, body.status, Actor("restaurant", ctx.user.id), note={"preparing": "Kitchen started preparing", "ready": "Marked ready for pickup", "cancelled": "Cancelled by restaurant"}[body.status], reason=body.reason)
    if body.status == "ready":
        from app.services import dispatch

        dispatch.offer_to_partners(db, o)  # in case nobody was assigned yet
    db.commit()
    db.refresh(o)
    return {"order": order_svc.order_dict(db, o, "restaurant")}


class DelayIn(BaseModel):
    minutes: int = Field(ge=1, le=45)
    reason: str = Field(default="Kitchen is busy")


@router.post("/orders/{order_id}/delay")
def delay_order(order_id: str, body: DelayIn, ctx: RestaurantContext = Depends(get_approved_ctx), db: Session = Depends(get_db)):
    if body.reason not in DELAY_REASONS:
        raise bad_request("invalid_reason", "Pick one of the standard delay reasons.", {"reasons": list(DELAY_REASONS)})
    o = _own_order(db, ctx, order_id)
    if o.status not in ("accepted", "preparing", "ready"):
        raise conflict("cannot_delay", "You can only report a delay while the order is being prepared.")
    order_svc.add_eta_delay(db, o, body.minutes, body.reason)
    db.commit()
    db.refresh(o)
    return {"order": order_svc.order_dict(db, o, "restaurant"), "reasons": list(DELAY_REASONS)}


@router.get("/delay-reasons")
def delay_reasons(ctx: RestaurantContext = Depends(get_restaurant_ctx)):
    return {"reasons": list(DELAY_REASONS)}


# --------------------------------------------------------------------------- reviews
@router.get("/reviews")
def list_reviews(rating: int | None = Query(None, ge=1, le=5), unanswered: bool = False, pager: Pager = Depends(), ctx: RestaurantContext = Depends(get_restaurant_ctx), db: Session = Depends(get_db)):
    stmt = select(Review).where(Review.restaurant_id == ctx.restaurant.id, Review.status == "published")
    if rating:
        stmt = stmt.where(Review.rating_overall == rating)
    if unanswered:
        stmt = stmt.where(Review.restaurant_response.is_(None))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Review.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    dist = dict(db.execute(select(Review.rating_overall, func.count()).where(Review.restaurant_id == ctx.restaurant.id, Review.status == "published").group_by(Review.rating_overall)).all())
    items = []
    for rv in rows:
        d = review_dict(rv)
        d["order_number"] = db.scalar(select(Order.order_number).where(Order.id == rv.order_id))
        items.append(d)
    return {**page_response(items, total, pager.page, pager.size), "summary": {"average": round(ctx.restaurant.rating_avg or 0, 2), "count": ctx.restaurant.rating_count, "distribution": {str(i): dist.get(i, 0) for i in range(5, 0, -1)}}}


class RespondIn(BaseModel):
    response: ShortText = Field(min_length=2, max_length=800)


def _own_review(db: Session, ctx: RestaurantContext, rid: str) -> Review:
    rv = db.get(Review, parse_uuid(rid, "review"))
    if not rv or rv.restaurant_id != ctx.restaurant.id:
        raise not_found("Review not found.", "review_not_found")
    return rv


@router.post("/reviews/{review_id}/respond")
def respond(review_id: str, body: RespondIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    rv = _own_review(db, ctx, review_id)
    rv.restaurant_response, rv.responded_at = body.response, utcnow()
    notify(db, rv.customer_id, "review_response", f"{ctx.restaurant.name} replied to your review", body.response[:140], {"order_id": str(rv.order_id)}, external=False)
    db.commit()
    return {"review": review_dict(rv)}


class ReportIn(BaseModel):
    reason: ShortText = Field(min_length=5, max_length=500)


@router.post("/reviews/{review_id}/report", status_code=201)
def report_review(review_id: str, body: ReportIn, ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    rv = _own_review(db, ctx, review_id)
    t = support.open_ticket(db, ctx.user, category="other", subject=f"Review reported by {ctx.restaurant.name}", description=f"Review {rv.id} — {body.reason}")
    db.commit()
    return {"ticket": support.ticket_dict(t), "message": "Thanks — our moderation team will review it. The review stays visible until then."}


# --------------------------------------------------------------------------- customers
@router.get("/customers")
def customers(sort: str = Query("spent", pattern="^(spent|orders|recent)$"), pager: Pager = Depends(), ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    rows = db.scalars(select(Order).where(Order.restaurant_id == ctx.restaurant.id, Order.status == "delivered").order_by(Order.placed_at.desc()).limit(3000)).unique().all()
    agg: dict[uuid.UUID, dict] = {}
    dish: dict[uuid.UUID, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for o in rows:
        a = agg.setdefault(o.customer_id, {"orders": 0, "spent": Decimal("0"), "last": o.placed_at, "first": o.placed_at, "customer": o.customer})
        a["orders"] += 1
        a["spent"] += o.subtotal - o.offer_discount
        a["first"] = min(a["first"], o.placed_at)
        a["last"] = max(a["last"], o.placed_at)
    ids = list(agg)
    if ids:
        for cid, name, qty in db.execute(select(Order.customer_id, OrderItem.name, func.sum(OrderItem.quantity)).join(OrderItem, OrderItem.order_id == Order.id).where(Order.restaurant_id == ctx.restaurant.id, Order.status == "delivered", Order.customer_id.in_(ids)).group_by(Order.customer_id, OrderItem.name)):
            dish[cid][name] += int(qty)
    out = []
    for cid, a in agg.items():
        full = (a["customer"].profile.full_name if a["customer"].profile else "Customer").split()
        name = full[0] + (f" {full[-1][0]}." if len(full) > 1 else "")  # contact details are never shared with restaurants
        fav = max(dish[cid].items(), key=lambda kv: kv[1])[0] if dish[cid] else None
        out.append({"id": str(cid), "name": name, "orders": a["orders"], "total_spent": float(a["spent"]), "average_order": float(round(a["spent"] / a["orders"], 2)), "last_order_at": a["last"].isoformat(), "first_order_at": a["first"].isoformat(), "favorite_dish": fav, "is_repeat": a["orders"] > 1})
    key = {"spent": lambda x: -x["total_spent"], "orders": lambda x: -x["orders"], "recent": lambda x: x["last_order_at"]}[sort]
    out.sort(key=key, reverse=(sort == "recent"))
    total = len(out)
    page = out[(pager.page - 1) * pager.size : pager.page * pager.size]
    return {**page_response(page, total, pager.page, pager.size), "summary": {"customers": total, "repeat": sum(1 for c in out if c["is_repeat"]), "repeat_rate": round(sum(1 for c in out if c["is_repeat"]) / total * 100, 1) if total else 0}}


# --------------------------------------------------------------------------- analytics
@router.get("/analytics")
def analytics_view(range: str = Query("7d", pattern="^(today|7d|30d|90d|custom)$"), start: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), end: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    return analytics.restaurant_analytics(db, ctx.restaurant.id, range, start, end)


# --------------------------------------------------------------------------- staff
def _staff_dict(s: RestaurantStaff, u: User) -> dict:
    return {"id": str(s.id), "user_id": str(u.id), "name": u.profile.full_name if u.profile else "", "email": u.email, "phone": u.profile.phone if u.profile else None, "role": s.staff_role, "is_active": s.is_active, "is_you": False, "created_at": s.created_at.isoformat()}


@router.get("/staff")
def list_staff(ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    rows = db.execute(select(RestaurantStaff, User).join(User, User.id == RestaurantStaff.user_id).where(RestaurantStaff.restaurant_id == ctx.restaurant.id).order_by(RestaurantStaff.created_at)).all()
    out = []
    for s, u in rows:
        d = _staff_dict(s, u)
        d["is_you"] = u.id == ctx.user.id
        out.append(d)
    return {"items": out, "can_manage": ctx.staff_role == "owner"}


class StaffIn(BaseModel):
    full_name: ShortText = Field(min_length=2, max_length=120)
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=254)
    phone: str | None = None
    password: str = Field(min_length=8, max_length=72)
    role: Literal["manager", "kitchen"] = "kitchen"


@router.post("/staff", status_code=201)
def add_staff(body: StaffIn, ctx: RestaurantContext = Depends(owner_only), db: Session = Depends(get_db)):
    u = accounts.create_user(db, email=body.email, password=body.password, full_name=body.full_name, role="restaurant", phone=body.phone, welcome_bonus=False)
    s = RestaurantStaff(restaurant_id=ctx.restaurant.id, user_id=u.id, staff_role=body.role)
    db.add(s)
    db.commit()
    return {"staff": _staff_dict(s, u)}


class StaffPatch(BaseModel):
    role: Literal["manager", "kitchen"] | None = None
    is_active: bool | None = None


def _staff(db: Session, ctx: RestaurantContext, sid: str) -> tuple[RestaurantStaff, User]:
    s = db.get(RestaurantStaff, parse_uuid(sid, "staff member"))
    if not s or s.restaurant_id != ctx.restaurant.id:
        raise not_found("Staff member not found.", "staff_not_found")
    if s.staff_role == "owner":
        raise forbidden("The owner account can't be changed.", "owner_protected")
    return s, db.get(User, s.user_id)


@router.patch("/staff/{staff_id}")
def update_staff(staff_id: str, body: StaffPatch, ctx: RestaurantContext = Depends(owner_only), db: Session = Depends(get_db)):
    s, u = _staff(db, ctx, staff_id)
    if body.role:
        s.staff_role = body.role
    if body.is_active is not None:
        s.is_active = body.is_active
    db.commit()
    return {"staff": _staff_dict(s, u)}


@router.delete("/staff/{staff_id}")
def remove_staff(staff_id: str, ctx: RestaurantContext = Depends(owner_only), db: Session = Depends(get_db)):
    s, _ = _staff(db, ctx, staff_id)
    s.is_active = False  # keep history; the row can be re-activated
    db.commit()
    return {"ok": True}


# --------------------------------------------------------------------------- documents & media
def _doc(d: RestaurantDocument) -> dict:
    return {"id": str(d.id), "doc_type": d.doc_type, "original_name": d.original_name, "status": d.status, "uploaded_at": d.uploaded_at.isoformat()}


@router.get("/documents")
def list_documents(ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    docs = db.scalars(select(RestaurantDocument).where(RestaurantDocument.restaurant_id == ctx.restaurant.id).order_by(RestaurantDocument.uploaded_at.desc())).all()
    return {"items": [_doc(d) for d in docs], "note": "Documents are stored privately and are only visible to Chaska's verification team."}


@router.post("/documents", status_code=201)
async def upload_document(doc_type: Literal["fssai", "gst", "pan", "bank_proof", "licence", "menu"] = Form(...), file: UploadFile = File(...), ctx: RestaurantContext = Depends(get_manager_ctx), db: Session = Depends(get_db)):
    data = await file.read(storage.MAX_BYTES + 1)
    _, ext = storage.validate_upload(data, file.content_type, documents=True)
    path = storage.get_storage().save(data, f"restaurants/{ctx.restaurant.id}", ext, private=True)
    d = RestaurantDocument(restaurant_id=ctx.restaurant.id, doc_type=doc_type, storage_path=path, original_name=(file.filename or "document")[:200])
    db.add(d)
    for aid in support.admin_ids(db):
        notify(db, aid, "restaurant_doc", "Document uploaded", f"{ctx.restaurant.name} · {doc_type}", {"restaurant_id": str(ctx.restaurant.id)}, external=False)
    publish_after_commit(db, "admin", {"type": "restaurant_document", "restaurant_id": str(ctx.restaurant.id)})
    db.commit()
    return {"document": _doc(d)}
