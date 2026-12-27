"""Delivery partner portal: availability, requests, active delivery flow, earnings, payouts, SOS and issues."""
from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import get_approved_partner, get_partner
from app.core.errors import bad_request, conflict, not_found
from app.core.realtime import publish_after_commit
from app.core.sanitize import ShortText, normalize_phone
from app.db.base import get_db, utcnow
from app.models import DeliveryAssignment, DeliveryPartner, Order, PayoutRequest, SupportTicket
from app.routers.common import Pager, page_response, parse_uuid
from app.services import dispatch, platform, support
from app.services.catalog import ist_now
from app.services.notifications import notify
from app.services.pricing import q2

router = APIRouter(prefix="/delivery", tags=["delivery"])


def _mask(v: str | None, keep: int = 4) -> str | None:
    if not v:
        return None
    return "•" * max(0, len(v) - keep) + v[-keep:]


def _ist_start(days_back: int = 0):
    s = ist_now().replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days_back)
    return s


def _utc(ist_dt):
    """IST wall-clock (aware) → UTC-aware datetime comparable with the DB values."""
    return ist_dt.astimezone(utcnow().tzinfo)


def partner_dict(db: Session, dp: DeliveryPartner) -> dict:
    p = dp.user.profile
    cfg = platform.get_group(db, "delivery")
    return {
        "id": str(dp.id),
        "name": p.full_name if p else "",
        "email": dp.user.email,
        "phone": p.phone if p else None,
        "avatar_url": p.avatar_url if p else None,
        "city": dp.city,
        "vehicle_type": dp.vehicle_type,
        "vehicle_number": dp.vehicle_number,
        "licence_no": _mask(dp.licence_no, 3),
        "licence_verified": dp.licence_verified,
        "id_type": dp.id_type,
        "id_number_masked": dp.id_number_masked,
        "id_verified": dp.id_verified,
        "bank_account_masked": _mask(dp.bank_account_no),
        "bank_ifsc": dp.bank_ifsc,
        "upi_id": dp.upi_id,
        "status": dp.status,
        "status_note": dp.status_note,
        "is_online": dp.is_online,
        "rating": round(dp.rating_avg, 2),
        "rating_count": dp.rating_count,
        "total_deliveries": dp.total_deliveries,
        "total_distance_km": round(dp.total_distance_km, 1),
        "wallet_balance": float(dp.wallet_balance),
        "min_withdrawal": cfg["min_withdrawal"],
        "joined_at": dp.created_at.isoformat(),
    }


def _today_stats(db: Session, dp: DeliveryPartner) -> dict:
    start = _utc(_ist_start())
    rows = db.scalars(select(DeliveryAssignment).where(DeliveryAssignment.partner_id == dp.id, DeliveryAssignment.status == "delivered", DeliveryAssignment.delivered_at >= start)).unique().all()
    cfg = platform.get_group(db, "delivery")
    n = len(rows)
    return {
        "deliveries": n,
        "earnings": float(sum((a.earning + a.bonus + a.tip + a.incentive for a in rows), Decimal("0"))),
        "incentive_target": int(cfg["daily_incentive_target"]),
        "incentive_amount": float(cfg["daily_incentive_amount"]),
        "incentive_remaining": max(0, int(cfg["daily_incentive_target"]) - n),
    }


def _active(db: Session, dp: DeliveryPartner) -> DeliveryAssignment | None:
    return db.scalar(select(DeliveryAssignment).where(DeliveryAssignment.partner_id == dp.id, DeliveryAssignment.status.in_(dispatch.ACTIVE_ASSIGN)).order_by(DeliveryAssignment.offered_at.desc()))


def _assignment(db: Session, partner: DeliveryPartner, aid: str) -> DeliveryAssignment:
    a = db.get(DeliveryAssignment, parse_uuid(aid, "delivery"))
    if not a or a.partner_id != partner.id:
        raise not_found("We couldn't find that delivery request.", "assignment_not_found")
    return a


# --------------------------------------------------------------------------- profile & availability
@router.get("/me")
def me(dp: DeliveryPartner = Depends(get_partner), db: Session = Depends(get_db)):
    dispatch.expire_offers(db)
    active = _active(db, dp)
    offered = db.scalar(select(func.count()).select_from(DeliveryAssignment).where(DeliveryAssignment.partner_id == dp.id, DeliveryAssignment.status == "offered", DeliveryAssignment.expires_at > utcnow()))
    db.commit()
    return {"partner": partner_dict(db, dp), "today": _today_stats(db, dp), "has_active": bool(active), "pending_requests": offered or 0}


class ProfileIn(BaseModel):
    city: ShortText | None = Field(None, max_length=100)
    vehicle_type: str | None = Field(None, pattern="^(bike|scooter|bicycle|ev)$")
    vehicle_number: ShortText | None = Field(None, max_length=20)
    licence_no: ShortText | None = Field(None, max_length=30)
    bank_account_no: str | None = Field(None, pattern=r"^\d{9,18}$")
    bank_ifsc: str | None = Field(None, pattern=r"^[A-Za-z]{4}0[A-Za-z0-9]{6}$")
    upi_id: str | None = Field(None, pattern=r"^[\w.\-]{2,}@[A-Za-z]{2,}$")
    phone: str | None = None
    full_name: ShortText | None = Field(None, max_length=120)


@router.put("/me")
def update_me(body: ProfileIn, dp: DeliveryPartner = Depends(get_partner), db: Session = Depends(get_db)):
    data = body.model_dump(exclude_unset=True)
    prof = dp.user.profile
    if "full_name" in data and data["full_name"]:
        prof.full_name = data.pop("full_name")
    data.pop("full_name", None)
    if "phone" in data:
        ph = normalize_phone(data.pop("phone"))
        if not ph:
            raise bad_request("invalid_phone", "Enter a valid 10-digit phone number.")
        prof.phone = ph
    if "bank_ifsc" in data and data["bank_ifsc"]:
        data["bank_ifsc"] = data["bank_ifsc"].upper()
    for k, v in data.items():
        setattr(dp, k, v or None if k in ("licence_no", "bank_account_no", "bank_ifsc", "upi_id") else v)
    db.commit()
    return {"partner": partner_dict(db, dp)}


class OnlineIn(BaseModel):
    online: bool
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)


@router.post("/online")
def set_online(body: OnlineIn, dp: DeliveryPartner = Depends(get_approved_partner), db: Session = Depends(get_db)):
    if not body.online and dispatch.partner_busy(db, dp.id):
        raise conflict("delivery_in_progress", "Finish your current delivery before going offline.")
    dp.is_online = body.online
    if body.lat is not None and body.lng is not None:
        dp.current_lat, dp.current_lng, dp.last_location_at = body.lat, body.lng, utcnow()
    assigned = 0
    if body.online:
        db.flush()
        assigned = dispatch.dispatch_pending(db)
    db.commit()
    return {"partner": partner_dict(db, dp), "new_requests": assigned}


class LocationIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


@router.post("/location")
def update_location(body: LocationIn, dp: DeliveryPartner = Depends(get_approved_partner), db: Session = Depends(get_db)):
    dispatch.record_location(db, dp, body.lat, body.lng)
    db.commit()
    return {"ok": True}


# --------------------------------------------------------------------------- requests
@router.get("/requests")
def list_requests(dp: DeliveryPartner = Depends(get_approved_partner), db: Session = Depends(get_db)):
    dispatch.expire_offers(db)
    if dp.is_online and not dispatch.partner_busy(db, dp.id):
        dispatch.dispatch_pending(db)
    rows = db.scalars(select(DeliveryAssignment).where(DeliveryAssignment.partner_id == dp.id, DeliveryAssignment.status == "offered", DeliveryAssignment.expires_at > utcnow()).order_by(DeliveryAssignment.offered_at.desc())).unique().all()
    out = [dispatch.assignment_dict(db, a) for a in rows]
    db.commit()
    return {"items": out, "is_online": dp.is_online, "busy": dispatch.partner_busy(db, dp.id)}


@router.post("/requests/{assignment_id}/accept")
def accept_request(assignment_id: str, dp: DeliveryPartner = Depends(get_approved_partner), db: Session = Depends(get_db)):
    a = _assignment(db, dp, assignment_id)
    try:
        dispatch.accept(db, a, dp)
    except Exception:
        db.commit()  # keep status changes such as 'expired' made before the error
        raise
    db.commit()
    db.refresh(a)
    return {"assignment": dispatch.assignment_dict(db, a)}


class RejectIn(BaseModel):
    reason: ShortText | None = Field(None, max_length=200)


@router.post("/requests/{assignment_id}/reject")
def reject_request(assignment_id: str, body: RejectIn | None = None, dp: DeliveryPartner = Depends(get_approved_partner), db: Session = Depends(get_db)):
    a = _assignment(db, dp, assignment_id)
    dispatch.reject(db, a, dp, body.reason if body else None)
    db.commit()
    return {"ok": True}


# --------------------------------------------------------------------------- active delivery
@router.get("/active")
def active_delivery(dp: DeliveryPartner = Depends(get_approved_partner), db: Session = Depends(get_db)):
    a = _active(db, dp)
    if not a:
        return {"assignment": None}
    d = dispatch.assignment_dict(db, a)
    o = a.order
    d["steps"] = [
        {"key": "arrived_restaurant", "label": "Reached restaurant", "done": a.arrived_restaurant_at is not None},
        {"key": "picked_up", "label": "Picked up order", "done": a.picked_up_at is not None},
        {"key": "arrived_customer", "label": "Reached customer", "done": a.arrived_customer_at is not None},
        {"key": "delivered", "label": "Delivered (OTP)", "done": False},
    ]
    d["next_step"] = {"accepted": "arrived_restaurant", "at_restaurant": "picked_up", "picked_up": "arrived_customer", "at_customer": "delivered"}[a.status]
    d["order_ready"] = o.status in ("ready", "picked_up", "near_you")
    d["otp_attempts_left"] = max(0, 5 - o.otp_attempts)
    return {"assignment": d}


class StepIn(BaseModel):
    step: str = Field(pattern="^(arrived_restaurant|picked_up|arrived_customer|delivered)$")
    otp: str | None = Field(None, pattern=r"^\d{4}$")


@router.post("/deliveries/{assignment_id}/step")
def delivery_step(assignment_id: str, body: StepIn, dp: DeliveryPartner = Depends(get_approved_partner), db: Session = Depends(get_db)):
    a = _assignment(db, dp, assignment_id)
    try:
        dispatch.advance(db, a, dp, body.step, body.otp)
    except Exception:
        db.commit()  # persist the OTP attempt counter
        raise
    db.commit()
    db.refresh(a)
    return {"assignment": dispatch.assignment_dict(db, a), "wallet_balance": float(dp.wallet_balance), "today": _today_stats(db, dp) if body.step == "delivered" else None}


# --------------------------------------------------------------------------- history & earnings
@router.get("/history")
def history(pager: Pager = Depends(), dp: DeliveryPartner = Depends(get_partner), db: Session = Depends(get_db)):
    stmt = select(DeliveryAssignment).where(DeliveryAssignment.partner_id == dp.id, DeliveryAssignment.status.in_(("delivered", "cancelled", "rejected", "expired")))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(DeliveryAssignment.offered_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    return page_response([dispatch.assignment_dict(db, a) for a in rows], total, pager.page, pager.size)


@router.get("/earnings")
def earnings(period: str = Query("week", alias="range", pattern="^(today|week|month)$"), dp: DeliveryPartner = Depends(get_partner), db: Session = Depends(get_db)):
    days = {"today": 1, "week": 7, "month": 30}[period]
    start = _utc(_ist_start(days - 1))
    rows = db.scalars(select(DeliveryAssignment).where(DeliveryAssignment.partner_id == dp.id, DeliveryAssignment.status == "delivered", DeliveryAssignment.delivered_at >= start).order_by(DeliveryAssignment.delivered_at.desc())).unique().all()
    daily: dict[str, dict] = defaultdict(lambda: {"deliveries": 0, "earning": Decimal("0"), "tips": Decimal("0"), "bonus": Decimal("0")})
    for a in rows:
        k = ist_now(a.delivered_at).date().isoformat()
        d = daily[k]
        d["deliveries"] += 1
        d["earning"] += a.earning
        d["tips"] += a.tip
        d["bonus"] += a.bonus + a.incentive
    series = []
    for i in range(days - 1, -1, -1):
        day = (_ist_start(i)).date().isoformat()
        d = daily.get(day, {"deliveries": 0, "earning": Decimal("0"), "tips": Decimal("0"), "bonus": Decimal("0")})
        series.append({"date": day, "deliveries": d["deliveries"], "earning": float(d["earning"]), "tips": float(d["tips"]), "bonus": float(d["bonus"]), "total": float(d["earning"] + d["tips"] + d["bonus"])})
    base = sum((a.earning for a in rows), Decimal("0"))
    tips = sum((a.tip for a in rows), Decimal("0"))
    bonus = sum((a.bonus for a in rows), Decimal("0"))
    incentive = sum((a.incentive for a in rows), Decimal("0"))
    total = base + tips + bonus + incentive
    dist = sum((a.pickup_distance_km + a.drop_distance_km for a in rows), 0.0)
    payouts = db.scalars(select(PayoutRequest).where(PayoutRequest.partner_id == dp.id).order_by(PayoutRequest.created_at.desc()).limit(20)).all()
    return {
        "range": period,
        "summary": {"deliveries": len(rows), "base": float(base), "tips": float(tips), "peak_bonus": float(bonus), "incentives": float(incentive), "total": float(total), "distance_km": round(dist, 1), "avg_per_delivery": float(q2(total / len(rows))) if rows else 0.0},
        "series": series,
        "wallet_balance": float(dp.wallet_balance),
        "min_withdrawal": platform.get_group(db, "delivery")["min_withdrawal"],
        "payouts": [_payout(p) for p in payouts],
        "recent": [{"order_number": a.order.order_number, "restaurant": a.order.restaurant.name, "delivered_at": a.delivered_at.isoformat(), "total": float(a.earning + a.bonus + a.tip + a.incentive), "tip": float(a.tip), "distance_km": round(a.pickup_distance_km + a.drop_distance_km, 1)} for a in rows[:15]],
    }


def _payout(p: PayoutRequest) -> dict:
    return {"id": str(p.id), "amount": float(p.amount), "destination": p.destination, "status": p.status, "note": p.note, "created_at": p.created_at.isoformat(), "processed_at": p.processed_at.isoformat() if p.processed_at else None}


class PayoutIn(BaseModel):
    amount: float = Field(gt=0, le=200000)


@router.post("/payouts", status_code=201)
def request_payout(body: PayoutIn, dp: DeliveryPartner = Depends(get_approved_partner), db: Session = Depends(get_db)):
    cfg = platform.get_group(db, "delivery")
    amount = q2(Decimal(str(body.amount)))
    if amount < Decimal(str(cfg["min_withdrawal"])):
        raise bad_request("below_minimum", f"Minimum withdrawal is ₹{cfg['min_withdrawal']}.")
    dest = f"UPI · {dp.upi_id}" if dp.upi_id else (f"Bank · {_mask(dp.bank_account_no)}" if dp.bank_account_no else None)
    if not dest:
        raise bad_request("no_payout_method", "Add a UPI ID or bank account in your profile before withdrawing.")
    # atomic debit so two quick requests can't overdraw
    res = db.execute(DeliveryPartner.__table__.update().where(DeliveryPartner.id == dp.id, DeliveryPartner.wallet_balance >= amount).values(wallet_balance=DeliveryPartner.wallet_balance - amount))
    if res.rowcount == 0:
        raise conflict("insufficient_balance", "Withdrawal is more than your available balance.")
    p = PayoutRequest(partner_id=dp.id, amount=amount, destination=dest, status="requested")
    db.add(p)
    db.flush()
    for aid in support.admin_ids(db):
        notify(db, aid, "payout", "Payout requested", f"₹{amount} · {dp.user.profile.full_name}", {"payout_id": str(p.id)}, external=False)
    publish_after_commit(db, "admin", {"type": "payout_requested", "payout_id": str(p.id)})
    db.commit()
    db.refresh(dp)
    return {"payout": _payout(p), "wallet_balance": float(dp.wallet_balance)}


# --------------------------------------------------------------------------- SOS & issues
class SosIn(BaseModel):
    message: ShortText = Field("I need urgent help.", max_length=400)
    order_id: str | None = None
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)


@router.post("/sos", status_code=201)
def sos(body: SosIn, dp: DeliveryPartner = Depends(get_partner), db: Session = Depends(get_db)):
    order = None
    if body.order_id:
        order = db.get(Order, parse_uuid(body.order_id, "order"))
        if order and order.partner_id != dp.id:
            order = None
    else:
        a = _active(db, dp)
        order = a.order if a else None
    loc = f" Last location: {body.lat:.5f}, {body.lng:.5f}." if body.lat is not None and body.lng is not None else ""
    t = support.open_ticket(db, dp.user, category="sos", subject="SOS from delivery partner", description=f"{body.message}{loc}", order=order)
    publish_after_commit(db, "admin", {"type": "sos", "ticket_id": str(t.id), "partner": dp.user.profile.full_name})
    db.commit()
    return {"ticket": support.ticket_dict(t, detail=True), "message": "Our safety team has been alerted and will call you shortly. If you're in immediate danger, call 112."}


class IssueIn(BaseModel):
    category: str = Field("delivery_issue", pattern="^(delivery_issue|payment_issue|account|restaurant_issue|other)$")
    subject: ShortText = Field(min_length=3, max_length=160)
    description: ShortText = Field(min_length=5, max_length=1500)
    order_id: str | None = None


@router.post("/issues", status_code=201)
def report_issue(body: IssueIn, dp: DeliveryPartner = Depends(get_partner), db: Session = Depends(get_db)):
    order = None
    if body.order_id:
        order = db.get(Order, parse_uuid(body.order_id, "order"))
        if not order or order.partner_id != dp.id:
            raise not_found("Order not found among your deliveries.", "order_not_found")
    t = support.open_ticket(db, dp.user, category=body.category, subject=body.subject, description=body.description, order=order)
    db.commit()
    return {"ticket": support.ticket_dict(t, detail=True)}


@router.get("/issues")
def list_issues(dp: DeliveryPartner = Depends(get_partner), db: Session = Depends(get_db)):
    rows = db.scalars(select(SupportTicket).where(SupportTicket.user_id == dp.user_id).order_by(SupportTicket.created_at.desc()).limit(50)).unique().all()
    return {"items": [support.ticket_dict(t, detail=True) for t in rows]}
