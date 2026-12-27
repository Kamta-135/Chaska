"""Payment abstraction. Razorpay in production, a faithful mock in DEMO_MODE. COD and Chaska Wallet are built in."""
from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Protocol

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import ApiError, bad_request, conflict, unavailable
from app.core.security import hmac_sha256_hex, random_code, safe_equal
from app.db.base import utcnow
from app.models import Order, Payment, Profile, Refund, WalletTransaction
from app.services.notifications import notify

ONLINE_METHODS = {"upi", "card", "netbanking"}
ALL_METHODS = ONLINE_METHODS | {"wallet", "cod"}


@dataclass
class VerifyResult:
    ok: bool
    provider_payment_id: str | None = None
    reason: str | None = None


class PaymentProvider(Protocol):
    name: str

    def create_order(self, amount: Decimal, receipt: str, notes: dict) -> dict: ...
    def verify(self, provider_order_id: str, payload: dict) -> VerifyResult: ...
    def refund(self, provider_payment_id: str, amount: Decimal, notes: dict) -> dict: ...
    def verify_webhook(self, body: bytes, signature: str) -> bool: ...
    def public_config(self) -> dict: ...


class MockProvider:
    """Behaves like a gateway: creates orders, verifies a signature, supports refunds. Demo only."""

    name = "mock"

    def create_order(self, amount, receipt, notes):
        return {"provider_order_id": f"mock_order_{random_code(12)}", "amount": float(amount), "currency": "INR"}

    def sign(self, provider_order_id: str, provider_payment_id: str) -> str:
        return hmac_sha256_hex(settings.jwt_secret, f"{provider_order_id}|{provider_payment_id}")

    def verify(self, provider_order_id, payload):
        outcome = payload.get("outcome", "success")
        if outcome != "success":
            return VerifyResult(False, None, payload.get("reason") or "Payment declined by the (mock) bank.")
        pid = payload.get("provider_payment_id") or f"mock_pay_{random_code(12)}"
        return VerifyResult(True, pid)

    def refund(self, provider_payment_id, amount, notes):
        return {"provider_refund_id": f"mock_rfnd_{random_code(10)}", "status": "processed"}

    def verify_webhook(self, body, signature):
        return bool(signature) and safe_equal(hmac_sha256_hex(settings.jwt_secret, body), signature)

    def public_config(self):
        return {"provider": "mock", "key_id": None}


class RazorpayProvider:
    name = "razorpay"
    base = "https://api.razorpay.com/v1"

    def _auth(self):
        return (settings.razorpay_key_id, settings.razorpay_key_secret)

    def create_order(self, amount, receipt, notes):
        r = httpx.post(
            f"{self.base}/orders",
            auth=self._auth(),
            json={"amount": int(amount * 100), "currency": "INR", "receipt": receipt[:40], "notes": notes},
            timeout=12,
        )
        if r.status_code >= 400:
            raise unavailable("payment_provider_error", "We couldn't start the payment. Please try again.")
        d = r.json()
        return {"provider_order_id": d["id"], "amount": float(amount), "currency": d["currency"], "key_id": settings.razorpay_key_id}

    def verify(self, provider_order_id, payload):
        pid, sig = payload.get("razorpay_payment_id") or payload.get("provider_payment_id"), payload.get("razorpay_signature") or payload.get("signature")
        if not pid or not sig:
            return VerifyResult(False, None, "Missing payment details.")
        expected = hmac_sha256_hex(settings.razorpay_key_secret, f"{provider_order_id}|{pid}")
        if not safe_equal(expected, sig):
            return VerifyResult(False, pid, "Payment signature verification failed.")
        return VerifyResult(True, pid)

    def refund(self, provider_payment_id, amount, notes):
        r = httpx.post(f"{self.base}/payments/{provider_payment_id}/refund", auth=self._auth(), json={"amount": int(amount * 100), "notes": notes}, timeout=12)
        if r.status_code >= 400:
            raise unavailable("refund_provider_error", "The payment provider couldn't process the refund right now.")
        d = r.json()
        return {"provider_refund_id": d["id"], "status": d.get("status", "pending")}

    def verify_webhook(self, body, signature):
        if not settings.razorpay_webhook_secret or not signature:
            return False
        return safe_equal(hmac_sha256_hex(settings.razorpay_webhook_secret, body), signature)

    def public_config(self):
        return {"provider": "razorpay", "key_id": settings.razorpay_key_id}


def get_provider() -> PaymentProvider:
    if settings.use_mock_payments:
        if not settings.demo_mode:
            raise unavailable("payment_provider_not_configured", "Online payments aren't configured yet. Please choose Cash on Delivery or Wallet.")
        return MockProvider()
    return RazorpayProvider()


# --------------------------------------------------------------------------------------- orchestration
def payment_dict(p: Payment) -> dict:
    return {
        "id": str(p.id),
        "order_id": str(p.order_id) if p.order_id else None,
        "purpose": "order" if p.order_id else "wallet_topup",
        "provider": p.provider,
        "method": p.method,
        "amount": float(p.amount),
        "currency": p.currency,
        "status": p.status,
        "provider_order_id": p.provider_order_id,
        "provider_payment_id": p.provider_payment_id,
        "failure_reason": p.failure_reason,
        "created_at": p.created_at.isoformat(),
    }


def wallet_debit(db: Session, user_id: uuid.UUID, amount: Decimal, ref: str, note: str) -> None:
    prof = db.get(Profile, user_id)
    if not prof or prof.wallet_balance < amount:
        raise conflict("insufficient_wallet", "Your Chaska Wallet balance is too low for this order.")
    prof.wallet_balance -= amount
    db.add(WalletTransaction(user_id=user_id, amount=-amount, type="payment", ref_id=ref, balance_after=prof.wallet_balance, note=note))


def wallet_credit(db: Session, user_id: uuid.UUID, amount: Decimal, kind: str, ref: str | None, note: str) -> Decimal:
    prof = db.get(Profile, user_id)
    prof.wallet_balance += amount
    db.add(WalletTransaction(user_id=user_id, amount=amount, type=kind, ref_id=ref, balance_after=prof.wallet_balance, note=note))
    return prof.wallet_balance


def initiate(db: Session, order: Order, method: str, *, amount: Decimal | None = None, group_member_id: uuid.UUID | None = None, payer_id: uuid.UUID | None = None) -> dict:
    """Create the payment record for an order and return what the client needs to complete it.

    `payer_id` is the person actually paying (a group member paying their share); defaults to the order's customer.
    """
    if method not in ALL_METHODS:
        raise bad_request("invalid_payment_method", "Choose a valid payment method.")
    amount = amount if amount is not None else order.total
    payer_id = payer_id or order.customer_id
    if group_member_id is None:
        order.payment_method = method
    if method == "cod":
        p = Payment(order_id=order.id, user_id=payer_id, provider="cod", method="cod", amount=amount, status="pending", group_member_id=group_member_id)
        db.add(p)
        order.payment_status = "cod_pending"
        db.flush()
        return {"kind": "cod", "payment": payment_dict(p)}
    if method == "wallet":
        wallet_debit(db, payer_id, amount, order.order_number, f"Order {order.order_number}")
        p = Payment(order_id=order.id, user_id=payer_id, provider="wallet", method="wallet", amount=amount, status="captured", group_member_id=group_member_id, provider_payment_id=f"wallet_{random_code(10)}")
        db.add(p)
        if group_member_id is None:  # a split share doesn't make the whole order 'paid'
            order.payment_status = "paid"
        db.flush()
        return {"kind": "wallet", "payment": payment_dict(p)}
    provider = get_provider()
    info = provider.create_order(amount, order.order_number, {"order_id": str(order.id)})
    p = Payment(
        order_id=order.id,
        user_id=payer_id,
        provider=provider.name,
        method=method,
        amount=amount,
        status="pending",
        provider_order_id=info["provider_order_id"],
        group_member_id=group_member_id,
    )
    db.add(p)
    if group_member_id is None:
        order.payment_status = "pending"
    db.flush()
    return {"kind": "online", "provider": provider.name, "payment": payment_dict(p), "amount": float(amount), "currency": "INR", "key_id": info.get("key_id"), "provider_order_id": info["provider_order_id"], "prefill_method": method}


def initiate_topup(db: Session, user_id: uuid.UUID, amount: Decimal) -> dict:
    """Wallet top-up through the same gateway as orders: a Payment with no order, credited once the gateway confirms it."""
    provider = get_provider()
    info = provider.create_order(amount, f"TOPUP-{random_code(8)}", {"user_id": str(user_id), "purpose": "wallet_topup"})
    p = Payment(order_id=None, user_id=user_id, provider=provider.name, method="upi", amount=amount, status="pending", provider_order_id=info["provider_order_id"], meta={"purpose": "wallet_topup"})
    db.add(p)
    db.flush()
    return {"kind": "online", "provider": provider.name, "payment": payment_dict(p), "amount": float(amount), "currency": "INR", "key_id": info.get("key_id"), "provider_order_id": info["provider_order_id"], "prefill_method": "upi"}


def on_topup_captured(db: Session, p: Payment) -> Decimal:
    """Credit the wallet exactly once (verify endpoint and webhook may both arrive)."""
    if (p.meta or {}).get("credited"):
        return db.get(Profile, p.user_id).wallet_balance
    p.meta = {**(p.meta or {}), "credited": True}
    bal = wallet_credit(db, p.user_id, p.amount, "topup", p.provider_payment_id, "Wallet top-up")
    notify(db, p.user_id, "wallet", "Wallet topped up", f"₹{p.amount} was added to your Chaska wallet.", {"payment_id": str(p.id)}, external=False)
    return bal


def confirm(db: Session, payment: Payment, payload: dict) -> tuple[bool, str | None]:
    """Verify with the provider. Idempotent: an already-captured payment returns success."""
    if payment.status == "captured":
        return True, None
    if payment.provider not in ("mock", "razorpay"):
        raise bad_request("not_online_payment", "This payment does not need confirmation.")
    if payment.provider == "mock" and not settings.demo_mode:
        raise bad_request("mock_disabled", "Mock payments are only available in demo mode.")
    provider = MockProvider() if payment.provider == "mock" else RazorpayProvider()
    res = provider.verify(payment.provider_order_id or "", payload)
    if res.ok:
        payment.status = "captured"
        payment.provider_payment_id = res.provider_payment_id
        payment.failure_reason = None
        return True, None
    payment.status = "failed"
    payment.failure_reason = res.reason
    return False, res.reason


def settings_provider_name() -> str:
    return "mock" if settings.use_mock_payments else "razorpay"


def create_refund(
    db: Session,
    order: Order,
    amount: Decimal,
    reason: str,
    *,
    status: str = "requested",
    requested_by=None,
    destination: str = "source",
    payment: Payment | None = None,
) -> Refund:
    pay = payment or db.scalar(select(Payment).where(Payment.order_id == order.id, Payment.status.in_(("captured", "partially_refunded"))).order_by(Payment.created_at.desc()))
    rf = Refund(order_id=order.id, payment_id=pay.id if pay else None, user_id=pay.user_id if pay else order.customer_id, amount=amount, reason=reason, status=status, destination=destination)
    db.add(rf)
    db.flush()
    return rf


def execute_refund(db: Session, rf: Refund, *, complete_now: bool) -> Refund:
    """Send the refund to the payment source (or wallet) and move status to processing/completed."""
    pay = db.get(Payment, rf.payment_id) if rf.payment_id else None
    order = db.get(Order, rf.order_id)
    if rf.destination == "wallet" or (pay and pay.provider == "wallet"):
        wallet_credit(db, rf.user_id, rf.amount, "refund", order.order_number, f"Refund for {order.order_number}")
        rf.status, rf.completed_at = "completed", utcnow()
    elif pay and pay.provider in ("mock", "razorpay") and pay.provider_payment_id:
        prov = MockProvider() if pay.provider == "mock" else RazorpayProvider()
        out = prov.refund(pay.provider_payment_id, rf.amount, {"order": order.order_number})
        rf.provider_refund_id = out["provider_refund_id"]
        if complete_now and out.get("status") == "processed":
            rf.status, rf.completed_at = "completed", utcnow()
        else:
            rf.status = "processing"
    else:  # nothing was charged online (e.g. COD) – nothing to send back
        rf.status, rf.completed_at = "completed", utcnow()
    if pay and rf.status == "completed":
        total_refunded = sum((r.amount for r in db.scalars(select(Refund).where(Refund.payment_id == pay.id, Refund.status == "completed"))), Decimal("0"))
        pay.status = "refunded" if total_refunded >= pay.amount else "partially_refunded"
        order.payment_status = "refunded" if pay.status == "refunded" else "partially_refunded"
    db.flush()
    if rf.status == "completed":
        notify(db, rf.user_id, "refund", "Refund completed", f"₹{rf.amount} for order {order.order_number} has been sent back.", {"order_id": str(order.id), "refund_id": str(rf.id)})
    else:
        notify(db, rf.user_id, "refund", "Refund on its way", f"₹{rf.amount} for order {order.order_number} is being processed.", {"order_id": str(order.id), "refund_id": str(rf.id)})
    return rf


def refund_dict(rf: Refund) -> dict:
    return {
        "id": str(rf.id),
        "order_id": str(rf.order_id),
        "order_number": rf.order.order_number if rf.order else None,
        "amount": float(rf.amount),
        "reason": rf.reason,
        "status": rf.status,
        "destination": rf.destination,
        "admin_note": rf.admin_note,
        "provider_refund_id": rf.provider_refund_id,
        "created_at": rf.created_at.isoformat(),
        "completed_at": rf.completed_at.isoformat() if rf.completed_at else None,
    }
