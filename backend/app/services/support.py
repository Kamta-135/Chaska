"""Support tickets shared by customers, restaurants, delivery partners and admins."""
from __future__ import annotations

import random

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Order, Role, SupportMessage, SupportTicket, User
from app.services.notifications import notify

CATEGORIES = {
    "payment_issue": "Payment issue",
    "order_issue": "Order issue",
    "missing_item": "Missing item",
    "wrong_item": "Wrong item",
    "late_delivery": "Late delivery",
    "refund_request": "Refund request",
    "restaurant_issue": "Restaurant issue",
    "delivery_partner_issue": "Delivery partner issue",
    "other": "Other",
    # portal-specific
    "delivery_issue": "Delivery issue",
    "sos": "Emergency / SOS",
    "account": "Account help",
    "menu_sync": "Menu / listing help",
}
PRIORITY = {"sos": "urgent", "late_delivery": "high", "missing_item": "high", "wrong_item": "high", "payment_issue": "high", "refund_request": "normal"}
STATUSES = ("open", "in_progress", "resolved", "closed")


def admin_ids(db: Session) -> list:
    return list(db.scalars(select(User.id).join(Role, Role.id == User.role_id).where(Role.name == "admin")))


def open_ticket(db: Session, user: User, *, category: str, subject: str, description: str, order: Order | None = None) -> SupportTicket:
    t = SupportTicket(
        ticket_no=f"KZ-T{random.randint(100000, 999999)}",
        user_id=user.id,
        order_id=order.id if order else None,
        category=category,
        subject=subject,
        description=description,
        priority=PRIORITY.get(category, "normal"),
    )
    db.add(t)
    db.flush()
    db.add(SupportMessage(ticket_id=t.id, sender_id=user.id, sender_role=user.role_name, body=description or subject))
    for aid in admin_ids(db):
        notify(db, aid, "support", f"New ticket · {CATEGORIES.get(category, category)}", subject, {"ticket_id": str(t.id)}, external=False)
    return t


def ticket_dict(t: SupportTicket, detail: bool = False) -> dict:
    d = {
        "id": str(t.id),
        "ticket_no": t.ticket_no,
        "category": t.category,
        "category_label": CATEGORIES.get(t.category, t.category),
        "subject": t.subject,
        "status": t.status,
        "priority": t.priority,
        "order_id": str(t.order_id) if t.order_id else None,
        "created_at": t.created_at.isoformat(),
        "updated_at": t.updated_at.isoformat(),
        "user": {"id": str(t.user_id), "name": t.user.profile.full_name if t.user and t.user.profile else "", "email": t.user.email if t.user else "", "role": t.user.role_name if t.user else ""},
    }
    if detail:
        d["description"] = t.description
        d["resolution"] = t.resolution
        d["messages"] = [{"id": str(m.id), "sender_role": m.sender_role, "body": m.body, "created_at": m.created_at.isoformat()} for m in t.messages]
    return d
