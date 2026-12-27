"""Group orders: create, invite link, join, add dishes, lock, checkout, split payments."""
from __future__ import annotations

import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.deps import get_optional_user, require_customer
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.realtime import publish_after_commit
from app.core.sanitize import ShortText, normalize_phone
from app.db.base import get_db
from app.models import Address, GroupOrder, GroupOrderMember, User
from app.routers.common import find_restaurant, parse_uuid
from app.routers.orders import AddressIn, address_snapshot
from app.services import catalog, groups as svc, orders as order_svc, platform
from app.services.groups import member_of

router = APIRouter(prefix="/group-orders", tags=["group-orders"])


def _broadcast(db: Session, g: GroupOrder, kind: str) -> None:
    publish_after_commit(db, f"group:{g.code}", {"type": "group_update", "event": kind, "code": g.code, "status": g.status})


def _preview(db: Session, g: GroupOrder) -> dict:
    """What a person with the invite link (not yet a member) is allowed to see."""
    org = next((m.display_name for m in g.members if m.user_id == g.organizer_id), "")
    from app.db.base import utcnow

    open_ = g.status in svc.OPEN_STATES and g.deadline_at > utcnow()
    return {
        "id": str(g.id),
        "code": g.code,
        "title": g.title,
        "status": g.status,
        "status_label": svc.STATUS_LABEL.get(g.status, g.status),
        "restaurant": catalog.restaurant_dict(g.restaurant),
        "organizer": {"name": org},
        "member_count": len(g.members),
        "per_person_budget": float(g.per_person_budget) if g.per_person_budget else None,
        "deadline_at": g.deadline_at.isoformat(),
        "seconds_left": max(0, int((g.deadline_at - utcnow()).total_seconds())) if open_ else 0,
        "can_join": open_,
        "is_member": False,
        "share_path": f"/group-order/{g.code}",
    }


def _full(db: Session, g: GroupOrder, user: User) -> dict:
    d = svc.group_dict(db, g, user)
    d["is_member"] = True
    return d


class CreateIn(BaseModel):
    restaurant_id: str
    deadline_minutes: int = Field(30, ge=5, le=1440)
    per_person_budget: float | None = Field(None, gt=0, le=10000)
    title: ShortText | None = Field(None, max_length=80)


@router.post("", status_code=201)
def create_group(body: CreateIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    r = find_restaurant(db, body.restaurant_id)
    if not catalog.is_open(r):
        raise conflict("restaurant_closed", f"{r.name} is closed right now.", {"opens_at": r.opens_at})
    g = svc.create(db, user, r, minutes=body.deadline_minutes, per_person_budget=Decimal(str(body.per_person_budget)) if body.per_person_budget else None, title=body.title)
    db.commit()
    db.refresh(g)
    return {"group": _full(db, g, user)}


@router.get("")
def my_groups(user: User = Depends(require_customer), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(GroupOrder)
        .join(GroupOrderMember, GroupOrderMember.group_order_id == GroupOrder.id)
        .where(or_(GroupOrder.organizer_id == user.id, GroupOrderMember.user_id == user.id))
        .order_by(GroupOrder.created_at.desc())
        .limit(30)
    ).unique().all()
    out = []
    for g in rows:
        p = _preview(db, g)
        p["is_organizer"] = g.organizer_id == user.id
        p["is_member"] = True
        out.append(p)
    db.commit()
    return {"items": out}


@router.get("/{code}")
def get_group(code: str, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    g = svc.get_by_code(db, code)
    db.commit()
    if user and member_of(g, user):
        return {"group": _full(db, g, user)}
    return {"group": _preview(db, g)}


@router.post("/{code}/join")
def join_group(code: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    g = svc.get_by_code(db, code)
    svc.join(db, g, user)
    _broadcast(db, g, "joined")
    db.commit()
    db.refresh(g)
    return {"group": _full(db, g, user)}


@router.post("/{code}/leave")
def leave_group(code: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    g = svc.get_by_code(db, code)
    m = member_of(g, user)
    if not m:
        raise not_found("You're not part of this group order.", "not_a_member")
    if user.id == g.organizer_id:
        raise conflict("organizer_cannot_leave", "The organizer can't leave. Lock and place the order, or ask everyone to stop adding dishes.")
    if g.status not in svc.OPEN_STATES:
        raise conflict("group_closed", "This group order is locked.")
    for gi in [i for i in g.items if i.member_id == m.id]:
        db.delete(gi)
    db.delete(m)
    db.flush()
    db.refresh(g)
    if not g.items and g.status == "ordering":
        g.status = "waiting"
    _broadcast(db, g, "left")
    db.commit()
    return {"ok": True}


class ItemIn(BaseModel):
    food_item_id: uuid.UUID
    quantity: int = Field(1, ge=1, le=15)
    variant_id: uuid.UUID | None = None
    addon_ids: list[uuid.UUID] = Field(default_factory=list, max_length=12)
    spice_level: int | None = Field(None, ge=0, le=4)
    instructions: ShortText | None = Field(None, max_length=300)


@router.post("/{code}/items", status_code=201)
def add_item(code: str, body: ItemIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    g = svc.get_by_code(db, code)
    svc.add_item(db, g, user, food_item_id=body.food_item_id, quantity=body.quantity, variant_id=body.variant_id, addon_ids=body.addon_ids, spice_level=body.spice_level, instructions=body.instructions)
    _broadcast(db, g, "item_added")
    db.commit()
    db.refresh(g)
    return {"group": _full(db, g, user)}


@router.delete("/{code}/items/{item_id}")
def remove_item(code: str, item_id: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    g = svc.get_by_code(db, code)
    svc.remove_item(db, g, user, parse_uuid(item_id, "item"))
    _broadcast(db, g, "item_removed")
    db.commit()
    db.refresh(g)
    return {"group": _full(db, g, user)}


@router.post("/{code}/lock")
def lock_group(code: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    g = svc.get_by_code(db, code)
    svc.lock(db, g, user)
    _broadcast(db, g, "locked")
    db.commit()
    db.refresh(g)
    return {"group": _full(db, g, user)}


class GroupCheckoutIn(BaseModel):
    address_id: uuid.UUID | None = None
    address: AddressIn | None = None
    contact_name: ShortText | None = None
    contact_phone: str | None = None
    delivery_instructions: ShortText | None = Field(None, max_length=300)
    payment_mode: str = Field("organizer", pattern="^(organizer|individual)$")
    payment_method: str = Field(pattern="^(upi|card|netbanking|wallet|cod)$")
    tip: float = Field(0, ge=0, le=500)
    coupon_code: ShortText | None = Field(None, max_length=40)


@router.post("/{code}/checkout", status_code=201)
def checkout_group(code: str, body: GroupCheckoutIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    platform.ensure_accepting_orders(db)
    g = svc.get_by_code(db, code, lazy_lock=True)
    if user.id != g.organizer_id:
        raise forbidden("Only the organizer can place the group order.", "not_organizer")
    if body.address_id:
        a = db.get(Address, body.address_id)
        if not a or a.user_id != user.id:
            raise not_found("Address not found.", "address_not_found")
        addr = address_snapshot(a)
    elif body.address:
        addr = address_snapshot(body.address)
    else:
        raise bad_request("address_required", "Choose a delivery address.")
    phone = normalize_phone(body.contact_phone or user.profile.phone)
    if not phone:
        raise bad_request("invalid_phone", "Add a valid 10-digit contact number so the delivery partner can reach you.")
    if g.status in svc.OPEN_STATES:  # organizer proceeding straight to checkout locks the order (raises group_empty if nobody added a dish)
        svc.lock(db, g, user)
    res = svc.checkout(
        db, g, user, address=addr, lat=addr["lat"], lng=addr["lng"], contact_name=body.contact_name or user.profile.full_name or "Customer", contact_phone=phone,
        instructions=body.delivery_instructions, payment_mode=body.payment_mode, method=body.payment_method, tip=Decimal(str(body.tip)), coupon_code=(body.coupon_code or "").strip().upper() or None,
    )
    order = res["order"]
    _broadcast(db, g, "placed")
    db.commit()
    db.refresh(g)
    db.refresh(order)
    return {"group": _full(db, g, user), "order": order_svc.order_dict(db, order, "customer"), "payment": res["payment"]}


class PayShareIn(BaseModel):
    payment_method: str = Field(pattern="^(upi|card|netbanking|wallet)$")


@router.post("/{code}/pay-share")
def pay_share(code: str, body: PayShareIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    g = svc.get_by_code(db, code)
    info = svc.pay_share(db, g, user, body.payment_method)
    _broadcast(db, g, "share_paid")
    db.commit()
    db.refresh(g)
    return {"group": _full(db, g, user), "payment": info}
