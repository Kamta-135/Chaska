"""Notification centre + pluggable delivery channels.

In-app notifications are always stored (and pushed over the WebSocket hub). Push / email / SMS / WhatsApp
are *channel adapters*: in DEMO_MODE (or when credentials are missing) they are simulated and logged, so the
architecture is exercised end-to-end without third-party accounts.
"""
from __future__ import annotations

import logging
import smtplib
import threading
import uuid
from email.message import EmailMessage
from typing import Any, Protocol

import httpx
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.realtime import publish_after_commit
from app.models import Notification, User, UserPreference

log = logging.getLogger("chaska.notify")

# event type -> (category used for user opt-outs)
CATEGORY = {
    "promotion": "promotions",
    "coupon": "promotions",
    "ai_recommendation": "ai_recommendations",
}


class Channel(Protocol):
    name: str

    def send(self, *, to: dict[str, Any], title: str, body: str, data: dict | None) -> None: ...


class LogChannel:
    """Simulated channel used in demo mode / when a provider is not configured."""

    def __init__(self, name: str):
        self.name = name

    def send(self, *, to, title, body, data):
        log.info("[simulated %s] to=%s title=%r body=%r", self.name, to.get("email") or to.get("phone") or to.get("user_id"), title, body)


class SmtpEmailChannel:
    name = "email"

    def send(self, *, to, title, body, data):
        if not to.get("email"):
            return
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = settings.email_from, to["email"], title
        msg.set_content(body)
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as s:
            s.starttls()
            if settings.smtp_user:
                s.login(settings.smtp_user, settings.smtp_password)
            s.send_message(msg)


class TwilioChannel:
    """SMS via Twilio; WhatsApp when `whatsapp=True` (uses the WhatsApp sender)."""

    def __init__(self, whatsapp: bool = False):
        self.whatsapp = whatsapp
        self.name = "whatsapp" if whatsapp else "sms"

    def send(self, *, to, title, body, data):
        phone = to.get("phone")
        if not phone:
            return
        frm = settings.whatsapp_from_number if self.whatsapp else settings.twilio_from_number
        prefix = "whatsapp:" if self.whatsapp else ""
        httpx.post(
            f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json",
            auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            data={"From": f"{prefix}{frm}", "To": f"{prefix}+91{phone}", "Body": f"{title}\n{body}"},
            timeout=10,
        )


class FcmPushChannel:
    """Push via FCM legacy HTTP API. Device tokens would live in a `push_tokens` table (schema-ready)."""

    name = "push"

    def send(self, *, to, title, body, data):
        token = to.get("push_token")
        if not token:
            return
        httpx.post(
            "https://fcm.googleapis.com/fcm/send",
            headers={"Authorization": f"key={settings.fcm_server_key}"},
            json={"to": token, "notification": {"title": title, "body": body}, "data": data or {}},
            timeout=10,
        )


def build_channels() -> dict[str, Channel]:
    live = not settings.demo_mode
    return {
        "push": FcmPushChannel() if live and settings.fcm_server_key else LogChannel("push"),
        "email": SmtpEmailChannel() if live and settings.smtp_host else LogChannel("email"),
        "sms": TwilioChannel() if live and settings.twilio_account_sid else LogChannel("sms"),
        "whatsapp": TwilioChannel(whatsapp=True) if live and settings.twilio_account_sid and settings.whatsapp_from_number else LogChannel("whatsapp"),
    }


def _external(channels: dict[str, Channel], enabled: list[str], to: dict, title: str, body: str, data: dict | None) -> None:
    def run():
        for name in enabled:
            ch = channels.get(name)
            if not ch:
                continue
            try:
                ch.send(to=to, title=title, body=body, data=data)
            except Exception:  # never let a provider failure break a request
                log.exception("channel %s failed", name)

    threading.Thread(target=run, daemon=True).start()


def notify(
    db: Session,
    user_id: uuid.UUID,
    type_: str,
    title: str,
    body: str = "",
    data: dict | None = None,
    *,
    external: bool = True,
) -> Notification | None:
    prefs = db.get(UserPreference, user_id)
    cfg = (prefs.notify if prefs and prefs.notify else {}) or {}
    category = CATEGORY.get(type_)
    if category and cfg.get(category) is False:
        return None
    n = Notification(user_id=user_id, type=type_, title=title, body=body, data=data or {})
    db.add(n)
    db.flush()
    payload = {"type": "notification", "notification": serialize(n)}
    publish_after_commit(db, f"user:{user_id}", payload)
    if external and type_ in {"order_delivered", "order_cancelled", "payment_failed", "refund", "order_placed", "promotion", "order_picked_up"}:
        chans = [c for c, on in (cfg.get("channels") or {}).items() if on and c != "in_app"]
        if chans:
            user = db.get(User, user_id)
            to = {"user_id": str(user_id), "email": user.email if user else None, "phone": user.profile.phone if user and user.profile else None}
            channels = build_channels()
            db.info.setdefault("after_commit_callbacks", []).append(lambda: _external(channels, chans, to, title, body, data))
    return n


def serialize(n: Notification) -> dict:
    return {
        "id": str(n.id),
        "type": n.type,
        "title": n.title,
        "body": n.body,
        "data": n.data or {},
        "is_read": n.is_read,
        "created_at": n.created_at.isoformat(),
    }


def unread_count(db: Session, user_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).select_from(Notification).where(Notification.user_id == user_id, Notification.is_read.is_(False))) or 0


def mark_all_read(db: Session, user_id: uuid.UUID) -> None:
    db.execute(update(Notification).where(Notification.user_id == user_id, Notification.is_read.is_(False)).values(is_read=True))


# run queued external sends only after the transaction actually committed
from sqlalchemy import event  # noqa: E402


@event.listens_for(Session, "after_commit")
def _run_callbacks(session: Session) -> None:  # pragma: no cover - thin
    for cb in session.info.pop("after_commit_callbacks", []) or []:
        try:
            cb()
        except Exception:
            log.exception("after-commit callback failed")


@event.listens_for(Session, "after_rollback")
def _drop_callbacks(session: Session) -> None:  # pragma: no cover - thin
    session.info.pop("after_commit_callbacks", None)
