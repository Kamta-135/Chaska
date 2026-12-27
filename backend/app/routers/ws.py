"""WebSocket endpoint: `/api/v1/ws?token=<access token>` (or send {"action":"auth","token":...} as the first frame).

Clients are auto-subscribed to their own channels (user:{id}, restaurant:{id}, partner:{id}, admin) and may ask for
`order:{id}` / `group:{code}` channels, which are permission-checked on every subscribe.
"""
from __future__ import annotations

import asyncio
import json
import logging
import uuid

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

from app.core.errors import ApiError
from app.core.realtime import hub
from app.db.base import SessionLocal
from app.models import DeliveryPartner, GroupOrder, GroupOrderMember, Order, User
from app.core.deps import resolve_user
from app.services import accounts

log = logging.getLogger("chaska.ws")
router = APIRouter(tags=["realtime"])
MAX_CHANNELS = 25


def _authenticate(token: str) -> tuple[uuid.UUID, str, list[str]]:
    with SessionLocal() as db:
        user: User = resolve_user(db, token)
        channels = [f"user:{user.id}"]
        role = user.role_name
        if role == "restaurant":
            found = accounts.restaurant_for_user(db, user)
            if found:
                channels.append(f"restaurant:{found[0].id}")
        elif role == "delivery":
            dp = accounts.partner_for_user(db, user)
            if dp:
                channels.append(f"partner:{dp.id}")
        elif role == "admin":
            channels.append("admin")
        return user.id, role, channels


def _can_subscribe(user_id: uuid.UUID, role: str, channel: str) -> bool:
    kind, _, ref = channel.partition(":")
    with SessionLocal() as db:
        if kind == "order":
            try:
                o = db.get(Order, uuid.UUID(ref))
            except ValueError:
                return False
            if not o:
                return False
            if role == "admin" or o.customer_id == user_id:
                return True
            if role == "restaurant":
                found = accounts.restaurant_for_user(db, db.get(User, user_id))
                return bool(found and found[0].id == o.restaurant_id)
            if role == "delivery":
                dp = accounts.partner_for_user(db, db.get(User, user_id))
                return bool(dp and o.partner_id == dp.id)
            if o.group_order_id:
                return db.query(GroupOrderMember.id).filter(GroupOrderMember.group_order_id == o.group_order_id, GroupOrderMember.user_id == user_id).first() is not None
            return False
        if kind == "group":
            g = db.query(GroupOrder).filter(GroupOrder.code == ref.upper()).first()
            if not g:
                return False
            return db.query(GroupOrderMember.id).filter(GroupOrderMember.group_order_id == g.id, GroupOrderMember.user_id == user_id).first() is not None
    return False


@router.websocket("/ws")
async def websocket_endpoint(ws: WebSocket, token: str | None = None):
    await ws.accept()
    hub.bind_loop(asyncio.get_running_loop())
    user_id: uuid.UUID | None = None
    role = ""
    subscribed: set[str] = set()

    async def authenticate(tok: str) -> bool:
        nonlocal user_id, role
        try:
            user_id, role, own = await run_in_threadpool(_authenticate, tok)
        except ApiError as e:
            await ws.send_json({"type": "error", "code": e.code, "message": e.message})
            return False
        for ch in own:
            await hub.subscribe(ws, ch)
            subscribed.add(ch)
        await ws.send_json({"type": "ready", "channels": sorted(subscribed), "role": role})
        return True

    try:
        if token:
            if not await authenticate(token):
                await ws.close(code=4401)
                return
        while True:
            try:
                raw = await asyncio.wait_for(ws.receive_text(), timeout=None if user_id else 15)
            except asyncio.TimeoutError:
                await ws.close(code=4401)
                return
            try:
                msg = json.loads(raw)
            except ValueError:
                await ws.send_json({"type": "error", "code": "bad_json", "message": "Send JSON messages."})
                continue
            action = msg.get("action")
            if action == "ping":
                await ws.send_json({"type": "pong"})
            elif action == "auth" and not user_id:
                if not await authenticate(str(msg.get("token") or "")):
                    await ws.close(code=4401)
                    return
            elif not user_id:
                await ws.send_json({"type": "error", "code": "unauthorized", "message": "Authenticate first."})
            elif action == "subscribe":
                ch = str(msg.get("channel") or "")
                if ch in subscribed:
                    await ws.send_json({"type": "subscribed", "channel": ch})
                elif len(subscribed) >= MAX_CHANNELS:
                    await ws.send_json({"type": "error", "code": "too_many_channels", "message": "Too many subscriptions."})
                elif await run_in_threadpool(_can_subscribe, user_id, role, ch):
                    await hub.subscribe(ws, ch)
                    subscribed.add(ch)
                    await ws.send_json({"type": "subscribed", "channel": ch})
                else:
                    await ws.send_json({"type": "error", "code": "forbidden", "message": "You can't subscribe to that channel.", "channel": ch})
            elif action == "unsubscribe":
                ch = str(msg.get("channel") or "")
                if ch.startswith(("order:", "group:")):
                    hub.channels.get(ch, set()).discard(ws)
                    subscribed.discard(ch)
                    await ws.send_json({"type": "unsubscribed", "channel": ch})
    except WebSocketDisconnect:
        pass
    except Exception:  # pragma: no cover - network failures
        log.debug("websocket closed with error", exc_info=True)
    finally:
        await hub.unsubscribe_all(ws)
