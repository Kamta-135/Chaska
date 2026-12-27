"""Customer account: profile, preferences, addresses, payment methods, wallet, passport, FoodCoins, challenges,
favorites, notifications, support tickets, refunds."""
from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.deps import get_current_user, require_customer
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.sanitize import ShortText, normalize_phone
from app.db.base import get_db, utcnow
from app.models import Address, Coupon, Favorite, FoodItem, Notification, Order, PaymentMethod, Profile, Recommendation, Refund, Restaurant, SearchHistory, SupportMessage, SupportTicket, User, UserPreference, WalletTransaction
from app.routers.common import Pager, page_response, parse_uuid
from app.routers.orders import AddressIn
from app.routers.public import _offer_card, coupon_card
from app.services import accounts, catalog, engagement, foodcoins, notifications, payments, platform
from app.services import support as support_svc
from app.services.catalog import item_dict, restaurant_dict

router = APIRouter(prefix="/me", tags=["me"])


# ------------------------------------------------------------------------------------------------ profile
class ProfileIn(BaseModel):
    full_name: ShortText | None = Field(None, min_length=2, max_length=120)
    phone: str | None = None
    avatar_url: str | None = Field(None, max_length=500)


@router.get("/profile")
def get_profile(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"user": accounts.user_dict(db, user)}


@router.patch("/profile")
def update_profile(body: ProfileIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = user.profile
    if body.full_name:
        p.full_name = body.full_name
    if "phone" in body.model_fields_set and body.phone is not None:
        phone = normalize_phone(body.phone)
        if body.phone and not phone:
            raise bad_request("invalid_phone", "Enter a valid 10-digit mobile number.")
        if phone and db.scalar(select(Profile.user_id).where(Profile.phone == phone, Profile.user_id != user.id)):
            raise conflict("phone_taken", "This phone number is already registered.")
        p.phone = phone
    if "avatar_url" in body.model_fields_set:
        if body.avatar_url and not body.avatar_url.startswith(("/media/", "https://")):
            raise bad_request("invalid_image", "Upload the photo through Chaska first.")
        p.avatar_url = body.avatar_url or None
    db.commit()
    return {"user": accounts.user_dict(db, user)}


class PrefsIn(BaseModel):
    diet: Literal["any", "veg", "non_veg", "vegan", "egg"] | None = None
    jain: bool | None = None
    spice_level: int | None = Field(None, ge=1, le=5)
    favorite_cuisines: list[ShortText] | None = Field(None, max_length=12)
    default_budget: int | None = Field(None, ge=0, le=20000)
    allergies: list[ShortText] | None = Field(None, max_length=12)
    personalization: bool | None = None
    notify: dict | None = None


def prefs_dict(p: UserPreference) -> dict:
    return {"diet": p.diet, "jain": p.jain, "spice_level": p.spice_level, "favorite_cuisines": p.favorite_cuisines or [], "default_budget": p.default_budget, "allergies": p.allergies or [], "personalization": p.personalization, "notify": p.notify}


@router.get("/preferences")
def get_prefs(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = db.get(UserPreference, user.id) or UserPreference(user_id=user.id)
    if not db.get(UserPreference, user.id):
        db.add(p)
        db.commit()
    return prefs_dict(p)


@router.put("/preferences")
def set_prefs(body: PrefsIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = db.get(UserPreference, user.id)
    if not p:
        p = UserPreference(user_id=user.id)
        db.add(p)
    for f in body.model_fields_set:
        v = getattr(body, f)
        if f == "notify" and v is not None:
            allowed = {"order_updates", "promotions", "ai_recommendations"}
            cur = dict(p.notify or {})
            for k in allowed:
                if k in v:
                    cur[k] = bool(v[k])
            if isinstance(v.get("channels"), dict):
                ch = dict(cur.get("channels") or {})
                for k in ("in_app", "push", "email", "sms", "whatsapp"):
                    if k in v["channels"]:
                        ch[k] = bool(v["channels"][k])
                cur["channels"] = ch
            p.notify = cur
        elif f == "default_budget" and v == 0:
            p.default_budget = None
        elif v is not None:
            setattr(p, f, v)
    db.commit()
    return prefs_dict(p)


@router.delete("/history")
def clear_history(user: User = Depends(require_customer), db: Session = Depends(get_db)):
    """Privacy control: forget searches and cached recommendations."""
    db.execute(delete(SearchHistory).where(SearchHistory.user_id == user.id))
    db.execute(delete(Recommendation).where(Recommendation.user_id == user.id))
    db.commit()
    return {"ok": True}


@router.post("/deactivate")
def deactivate(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    user.is_active = False
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------------------------------ addresses
def address_dict(a: Address) -> dict:
    return {"id": str(a.id), "label": a.label, "contact_name": a.contact_name, "contact_phone": a.contact_phone, "line1": a.line1, "line2": a.line2, "landmark": a.landmark, "area": a.area, "city": a.city, "state": a.state, "pincode": a.pincode, "lat": a.lat, "lng": a.lng, "is_default": a.is_default}


@router.get("/addresses")
def list_addresses(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Address).where(Address.user_id == user.id).order_by(Address.is_default.desc(), Address.created_at)).all()
    return {"items": [address_dict(a) for a in rows]}


def _set_default(db: Session, user: User, a: Address) -> None:
    for o in db.scalars(select(Address).where(Address.user_id == user.id, Address.id != a.id)):
        o.is_default = False
    a.is_default = True


@router.post("/addresses", status_code=201)
def add_address(body: AddressIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    n = db.scalar(select(func.count()).select_from(Address).where(Address.user_id == user.id)) or 0
    if n >= 10:
        raise conflict("address_limit", "You can save up to 10 addresses.")
    a = Address(user_id=user.id, contact_name=body.contact_name or user.profile.full_name, contact_phone=normalize_phone(body.contact_phone) or user.profile.phone, label=body.label, line1=body.line1, line2=body.line2, landmark=body.landmark, area=body.area, city=body.city, state=body.state, pincode=body.pincode, lat=body.lat, lng=body.lng)
    db.add(a)
    db.flush()
    if body.is_default or n == 0:
        _set_default(db, user, a)
    db.commit()
    return address_dict(a)


@router.put("/addresses/{address_id}")
def update_address(address_id: str, body: AddressIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    a = db.get(Address, parse_uuid(address_id, "address"))
    if not a or a.user_id != user.id:
        raise not_found("Address not found.", "address_not_found")
    for f in ("label", "line1", "line2", "landmark", "area", "city", "state", "pincode", "lat", "lng"):
        setattr(a, f, getattr(body, f))
    if body.contact_name:
        a.contact_name = body.contact_name
    if body.contact_phone:
        a.contact_phone = normalize_phone(body.contact_phone)
    if body.is_default:
        _set_default(db, user, a)
    db.commit()
    return address_dict(a)


@router.delete("/addresses/{address_id}")
def delete_address(address_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    a = db.get(Address, parse_uuid(address_id, "address"))
    if not a or a.user_id != user.id:
        raise not_found("Address not found.", "address_not_found")
    was_default = a.is_default
    db.delete(a)
    db.flush()
    if was_default:
        nxt = db.scalar(select(Address).where(Address.user_id == user.id).order_by(Address.created_at))
        if nxt:
            nxt.is_default = True
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------------------------------ payment methods & wallet
class PaymentMethodIn(BaseModel):
    type: Literal["upi", "card", "netbanking", "wallet"]
    label: ShortText = Field(min_length=2, max_length=80)
    upi_id: str | None = Field(None, pattern=r"^[\w.\-]{2,}@[\w]{2,}$")
    card_last4: str | None = Field(None, pattern=r"^\d{4}$")
    card_network: Literal["visa", "mastercard", "rupay", "amex"] | None = None
    bank: ShortText | None = None
    is_default: bool = False


def pm_dict(m: PaymentMethod) -> dict:
    return {"id": str(m.id), "type": m.type, "label": m.label, "details": m.details, "is_default": m.is_default}


@router.get("/payment-methods")
def list_pm(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(PaymentMethod).where(PaymentMethod.user_id == user.id).order_by(PaymentMethod.is_default.desc(), PaymentMethod.created_at)).all()
    return {"items": [pm_dict(m) for m in rows], "wallet_balance": float(user.profile.wallet_balance)}


@router.post("/payment-methods", status_code=201)
def add_pm(body: PaymentMethodIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Only masked references are stored – raw card numbers/CVV never touch our servers (the gateway tokenises them)."""
    details: dict = {}
    if body.type == "upi":
        if not body.upi_id:
            raise bad_request("upi_required", "Enter your UPI ID (e.g. name@bank).")
        details = {"upi_id": body.upi_id}
    elif body.type == "card":
        if not body.card_last4:
            raise bad_request("card_required", "Enter the last 4 digits of the card.")
        details = {"last4": body.card_last4, "network": body.card_network or "visa"}
    elif body.type == "netbanking":
        details = {"bank": body.bank or "Bank"}
    m = PaymentMethod(user_id=user.id, type=body.type, label=body.label, details=details, is_default=body.is_default)
    db.add(m)
    db.flush()
    if body.is_default:
        for o in db.scalars(select(PaymentMethod).where(PaymentMethod.user_id == user.id, PaymentMethod.id != m.id)):
            o.is_default = False
    db.commit()
    return pm_dict(m)


@router.put("/payment-methods/{pm_id}/default")
def default_pm(pm_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    m = db.get(PaymentMethod, parse_uuid(pm_id, "payment method"))
    if not m or m.user_id != user.id:
        raise not_found("Payment method not found.")
    for o in db.scalars(select(PaymentMethod).where(PaymentMethod.user_id == user.id)):
        o.is_default = o.id == m.id
    db.commit()
    return pm_dict(m)


@router.delete("/payment-methods/{pm_id}")
def delete_pm(pm_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    m = db.get(PaymentMethod, parse_uuid(pm_id, "payment method"))
    if not m or m.user_id != user.id:
        raise not_found("Payment method not found.")
    db.delete(m)
    db.commit()
    return {"ok": True}


class TopupIn(BaseModel):
    amount: int = Field(ge=50, le=10000)


@router.post("/wallet/topup", status_code=201)
def wallet_topup(body: TopupIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    """Starts a gateway payment; the wallet is credited only after the payment is verified (POST /payments/verify or the webhook)."""
    info = payments.initiate_topup(db, user.id, Decimal(body.amount))
    db.commit()
    return info


@router.get("/wallet")
def wallet(pager: Pager = Depends(), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    total = db.scalar(select(func.count()).select_from(WalletTransaction).where(WalletTransaction.user_id == user.id)) or 0
    rows = db.scalars(select(WalletTransaction).where(WalletTransaction.user_id == user.id).order_by(WalletTransaction.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).all()
    return {"balance": float(user.profile.wallet_balance), **page_response([{"id": str(t.id), "amount": float(t.amount), "type": t.type, "note": t.note, "balance_after": float(t.balance_after), "created_at": t.created_at.isoformat()} for t in rows], total, pager.page, pager.size)}


# ------------------------------------------------------------------------------------------------ passport / foodcoins / challenges
@router.get("/passport")
def passport(user: User = Depends(require_customer), db: Session = Depends(get_db)):
    p = engagement.passport(db, user.id)
    db.commit()
    return p


@router.get("/foodcoins")
def coins(pager: Pager = Depends(), user: User = Depends(require_customer), db: Session = Depends(get_db)):
    w = foodcoins.get_wallet(db, user.id)
    total = db.scalar(select(func.count()).select_from(foodcoins.FoodcoinsTransaction).where(foodcoins.FoodcoinsTransaction.user_id == user.id)) or 0
    rows = foodcoins.transactions(db, user.id, pager.size, (pager.page - 1) * pager.size)
    cfg = platform.get_group(db, "foodcoins")
    db.commit()
    return {
        "balance": w.balance,
        "lifetime_earned": w.lifetime_earned,
        "lifetime_redeemed": w.lifetime_redeemed,
        "value_inr": float(foodcoins.coins_to_inr(db, w.balance)),
        "coin_value": float(cfg["coin_value_inr"]),
        "rules": {"earn": f"Earn {cfg['earn_per_100']} coins per ₹100 spent", "redeem": f"1 coin = ₹{cfg['coin_value_inr']}. Use up to {cfg['max_redeem_pct']}% of a food bill at checkout.", "bonuses": {"review": cfg["review_bonus"], "photo_review": cfg["photo_review_bonus"], "referral": cfg["referral_bonus"], "group_organizer": cfg["group_organizer_bonus"], "group_member": cfg["group_member_bonus"], "first_order": cfg["first_order_bonus"]}},
        "rewards": foodcoins.REWARDS,
        "transactions": page_response([{"id": str(t.id), "amount": t.amount, "kind": t.kind, "reason": t.reason, "description": t.description, "balance_after": t.balance_after, "created_at": t.created_at.isoformat()} for t in rows], total, pager.page, pager.size),
        "referral_code": user.profile.referral_code,
    }


class RedeemIn(BaseModel):
    reward_id: str


@router.post("/foodcoins/redeem")
def redeem(body: RedeemIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    c = foodcoins.redeem_reward(db, user.id, body.reward_id)
    db.commit()
    return {"coupon": {"code": c.code, "title": c.title, "description": c.description, "expires_at": c.expires_at.isoformat()}, "balance": foodcoins.get_wallet(db, user.id).balance}


@router.get("/challenges")
def challenges(user: User = Depends(require_customer), db: Session = Depends(get_db)):
    out = engagement.list_challenges(db, user.id)
    db.commit()
    return {"items": out}


@router.get("/coupons")
def my_coupons(user: User = Depends(require_customer), db: Session = Depends(get_db)):
    now = utcnow()
    rn = {r.id: r for r in db.scalars(select(Restaurant))}
    rows = db.scalars(select(Coupon).where(Coupon.assigned_user_id == user.id).order_by(Coupon.created_at.desc())).all()
    return {"items": [{**coupon_card(c, rn), "used": c.used_count > 0, "expired": bool(c.expires_at and c.expires_at < now)} for c in rows]}


# ------------------------------------------------------------------------------------------------ favorites
class FavIn(BaseModel):
    kind: Literal["restaurant", "dish", "cuisine"]
    ref: str = Field(min_length=1, max_length=80)


@router.get("/favorites")
def favorites(lat: float | None = None, lng: float | None = None, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    from app.services import search as search_svc

    ctx = search_svc.build_ctx(db, user, lat, lng)
    favs = db.scalars(select(Favorite).where(Favorite.user_id == user.id).order_by(Favorite.created_at.desc())).all()
    rest_ids = [uuid.UUID(f.ref) for f in favs if f.kind == "restaurant"]
    dish_ids = [uuid.UUID(f.ref) for f in favs if f.kind == "dish"]
    rests = {r.id: r for r in db.scalars(select(Restaurant).where(Restaurant.id.in_(rest_ids or [uuid.uuid4()])))}
    dishes = {i.id: i for i in db.scalars(select(FoodItem).where(FoodItem.id.in_(dish_ids or [uuid.uuid4()])).options(joinedload(FoodItem.restaurant), joinedload(FoodItem.food_category), selectinload(FoodItem.variants), selectinload(FoodItem.addon_links))).unique()}
    return {
        "restaurants": [restaurant_dict(rests[i], lat=ctx.lat, lng=ctx.lng, offers=ctx.offer_map, fee_cfg=ctx.fees) for i in rest_ids if i in rests],
        "dishes": [item_dict(dishes[i], lat=ctx.lat, lng=ctx.lng, fee_cfg=ctx.fees) for i in dish_ids if i in dishes],
        "cuisines": [f.ref for f in favs if f.kind == "cuisine"],
        "ids": {"restaurant": [str(i) for i in rest_ids], "dish": [str(i) for i in dish_ids], "cuisine": [f.ref for f in favs if f.kind == "cuisine"]},
    }


@router.get("/favorites/ids")
def favorite_ids(user: User = Depends(require_customer), db: Session = Depends(get_db)):
    favs = db.scalars(select(Favorite).where(Favorite.user_id == user.id)).all()
    return {k: [f.ref for f in favs if f.kind == k] for k in ("restaurant", "dish", "cuisine")}


@router.post("/favorites", status_code=201)
def add_favorite(body: FavIn, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    ref = body.ref.strip()
    if body.kind == "restaurant":
        if not db.get(Restaurant, parse_uuid(ref, "restaurant")):
            raise not_found("Restaurant not found.")
        ref = str(parse_uuid(ref))
    elif body.kind == "dish":
        if not db.get(FoodItem, parse_uuid(ref, "dish")):
            raise not_found("Dish not found.")
        ref = str(parse_uuid(ref))
    if not db.scalar(select(Favorite.id).where(Favorite.user_id == user.id, Favorite.kind == body.kind, Favorite.ref == ref)):
        db.add(Favorite(user_id=user.id, kind=body.kind, ref=ref))
        db.commit()
    return {"ok": True}


@router.delete("/favorites")
def remove_favorite(kind: Literal["restaurant", "dish", "cuisine"], ref: str, user: User = Depends(require_customer), db: Session = Depends(get_db)):
    db.execute(delete(Favorite).where(Favorite.user_id == user.id, Favorite.kind == kind, Favorite.ref == ref))
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------------------------------ notifications
@router.get("/notifications")
def list_notifications(unread: bool = False, pager: Pager = Depends(), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Notification).where(Notification.user_id == user.id)
    if unread:
        stmt = stmt.where(Notification.is_read.is_(False))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Notification.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).all()
    return {**page_response([notifications.serialize(n) for n in rows], total, pager.page, pager.size), "unread": notifications.unread_count(db, user.id)}


@router.get("/notifications/unread-count")
def unread(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"unread": notifications.unread_count(db, user.id)}


@router.post("/notifications/read-all")
def read_all(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    notifications.mark_all_read(db, user.id)
    db.commit()
    return {"ok": True}


@router.post("/notifications/{nid}/read")
def read_one(nid: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    n = db.get(Notification, parse_uuid(nid, "notification"))
    if not n or n.user_id != user.id:
        raise not_found("Notification not found.")
    n.is_read = True
    db.commit()
    return {"ok": True}


@router.delete("/notifications")
def clear_notifications(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.execute(delete(Notification).where(Notification.user_id == user.id))
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------------------------------ support & refunds
class TicketIn(BaseModel):
    category: str = Field(pattern="^(payment_issue|order_issue|missing_item|wrong_item|late_delivery|refund_request|restaurant_issue|delivery_partner_issue|other|delivery_issue|sos|account|menu_sync)$")
    subject: ShortText = Field(min_length=4, max_length=160)
    description: ShortText = Field("", max_length=2000)
    order_id: uuid.UUID | None = None


class MessageIn(BaseModel):
    body: ShortText = Field(min_length=1, max_length=2000)


@router.get("/support/categories")
def ticket_categories():
    customer = ["payment_issue", "order_issue", "missing_item", "wrong_item", "late_delivery", "refund_request", "restaurant_issue", "delivery_partner_issue", "other"]
    return {"items": [{"key": k, "label": support_svc.CATEGORIES[k]} for k in customer]}


def _may_reference_order(db: Session, user: User, order: Order) -> bool:
    """A ticket may only reference an order the user is actually part of (customer, its restaurant's staff, its delivery partner) – admins may reference any."""
    from app.models import DeliveryPartner, RestaurantStaff

    role = user.role_name
    if role == "admin":
        return True
    if role == "customer":
        return order.customer_id == user.id
    if role == "restaurant":
        return bool(db.scalar(select(RestaurantStaff.id).where(RestaurantStaff.user_id == user.id, RestaurantStaff.restaurant_id == order.restaurant_id, RestaurantStaff.is_active.is_(True))))
    if role == "delivery":
        pid = db.scalar(select(DeliveryPartner.id).where(DeliveryPartner.user_id == user.id))
        return pid is not None and order.partner_id == pid
    return False


@router.post("/support/tickets", status_code=201)
def create_ticket(body: TicketIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    order = None
    if body.order_id:
        order = db.get(Order, body.order_id)
        if not order or not _may_reference_order(db, user, order):
            raise not_found("We couldn't find that order.", "order_not_found")
    t = support_svc.open_ticket(db, user, category=body.category, subject=body.subject, description=body.description, order=order)
    db.commit()
    return {"ticket": support_svc.ticket_dict(t, True)}


@router.get("/support/tickets")
def my_tickets(pager: Pager = Depends(), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(SupportTicket).where(SupportTicket.user_id == user.id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(SupportTicket.created_at.desc()).limit(pager.size).offset((pager.page - 1) * pager.size)).unique().all()
    return page_response([support_svc.ticket_dict(t) for t in rows], total, pager.page, pager.size)


def _own_ticket(db: Session, user: User, tid: str) -> SupportTicket:
    t = db.get(SupportTicket, parse_uuid(tid, "ticket"))
    if not t or t.user_id != user.id:
        raise not_found("Ticket not found.", "ticket_not_found")
    return t


@router.get("/support/tickets/{tid}")
def ticket_detail(tid: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"ticket": support_svc.ticket_dict(_own_ticket(db, user, tid), True)}


@router.post("/support/tickets/{tid}/messages", status_code=201)
def ticket_reply(tid: str, body: MessageIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    t = _own_ticket(db, user, tid)
    if t.status == "closed":
        raise conflict("ticket_closed", "This ticket is closed. Please open a new one.")
    db.add(SupportMessage(ticket_id=t.id, sender_id=user.id, sender_role=user.role_name, body=body.body))
    if t.status == "resolved":
        t.status = "open"
    t.updated_at = utcnow()
    db.commit()
    db.refresh(t)
    return {"ticket": support_svc.ticket_dict(t, True)}


@router.get("/refunds")
def my_refunds(user: User = Depends(require_customer), db: Session = Depends(get_db)):
    rows = db.scalars(select(Refund).where(Refund.user_id == user.id).order_by(Refund.created_at.desc())).unique().all()
    return {"items": [payments.refund_dict(r) for r in rows]}
