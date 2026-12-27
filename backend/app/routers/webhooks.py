"""Payment-provider webhooks. Signatures are verified with the raw body; handlers are idempotent."""
from __future__ import annotations

import json
import logging
from decimal import Decimal

from fastapi import APIRouter, Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import bad_request, unauthorized
from app.db.base import get_db, utcnow
from app.models import Payment, Refund
from app.services import orders as order_svc, payments
from app.services.notifications import notify
from app.services.payments import MockProvider, RazorpayProvider

log = logging.getLogger("chaska.webhooks")
router = APIRouter(prefix="/webhooks", tags=["webhooks"])


async def _verified_event(request: Request, signature: str | None, provider) -> dict:
    body = await request.body()
    if not provider.verify_webhook(body, signature or ""):
        raise unauthorized("Invalid webhook signature.", "invalid_signature")
    try:
        return json.loads(body)
    except ValueError:
        raise bad_request("invalid_payload", "Malformed webhook body.")


def _apply(db: Session, event: dict) -> str:
    kind = event.get("event", "")
    ent = ((event.get("payload") or {}).get("payment") or {}).get("entity") or {}
    if kind in ("payment.captured", "order.paid", "payment.authorized"):
        if kind == "order.paid":
            ent = ((event.get("payload") or {}).get("payment") or {}).get("entity") or {}
        order_id = ent.get("order_id")
        p = db.scalar(select(Payment).where(Payment.provider_order_id == order_id)) if order_id else None
        if not p:
            return "ignored:unknown_order"
        if p.status == "captured":
            return "duplicate"
        p.status, p.provider_payment_id, p.failure_reason = "captured", ent.get("id") or p.provider_payment_id, None
        if p.order_id is None:
            payments.on_topup_captured(db, p)
        else:
            order_svc.on_payment_captured(db, p)
        return "captured"
    if kind == "payment.failed":
        p = db.scalar(select(Payment).where(Payment.provider_order_id == ent.get("order_id")))
        if not p or p.status in ("captured", "failed"):
            return "duplicate" if p else "ignored:unknown_order"
        p.status, p.failure_reason = "failed", (ent.get("error_description") or "Payment failed")[:300]
        if p.order_id is not None:
            order_svc.on_payment_failed(db, p)
        return "failed"
    if kind in ("refund.processed", "refund.failed"):
        rent = ((event.get("payload") or {}).get("refund") or {}).get("entity") or {}
        rf = db.scalar(select(Refund).where(Refund.provider_refund_id == rent.get("id")))
        if not rf:
            return "ignored:unknown_refund"
        if kind == "refund.processed" and rf.status != "completed":
            rf.status, rf.completed_at = "completed", utcnow()
            pay = db.get(Payment, rf.payment_id) if rf.payment_id else None
            if pay:
                total = sum((r.amount for r in db.scalars(select(Refund).where(Refund.payment_id == pay.id, Refund.status == "completed"))), Decimal("0"))
                pay.status = "refunded" if total >= pay.amount else "partially_refunded"
                rf.order.payment_status = "refunded" if pay.status == "refunded" else "partially_refunded"
            notify(db, rf.user_id, "refund", "Refund completed", f"₹{rf.amount} for order {rf.order.order_number} has reached your account.", {"order_id": str(rf.order_id)})
            return "refund_completed"
        if kind == "refund.failed" and rf.status not in ("completed", "rejected"):
            rf.status, rf.admin_note = "approved", "Gateway reported a failure — retry or refund to wallet."
            return "refund_failed"
        return "duplicate"
    return "ignored:event"


@router.post("/razorpay")
async def razorpay(request: Request, x_razorpay_signature: str | None = Header(None), db: Session = Depends(get_db)):
    event = await _verified_event(request, x_razorpay_signature, RazorpayProvider())
    result = _apply(db, event)
    db.commit()
    log.info("razorpay webhook %s → %s", event.get("event"), result)
    return {"status": result}


@router.post("/mock")
async def mock(request: Request, x_signature: str | None = Header(None), db: Session = Depends(get_db)):
    """Signed with JWT_SECRET; lets you exercise the webhook path in DEMO_MODE. Disabled otherwise."""
    if not settings.demo_mode:
        raise unauthorized("Mock webhooks are disabled.", "mock_disabled")
    event = await _verified_event(request, x_signature, MockProvider())
    result = _apply(db, event)
    db.commit()
    return {"status": result}
