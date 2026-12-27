"""Realtime architecture.

`Hub` fans JSON events out to WebSocket subscribers by channel name:
    user:{id}  restaurant:{id}  partner:{id}  order:{id}  admin

Events are published *after the DB transaction commits* (`publish_after_commit`), so clients never see
state that was rolled back. The in-memory hub can be replaced by Redis pub/sub (settings.redis_url)
without touching callers – only `Hub.publish` needs a different transport.
"""
from __future__ import annotations

import asyncio
import json
import logging
from collections import defaultdict
from typing import Any

from fastapi import WebSocket
from sqlalchemy import event
from sqlalchemy.orm import Session

log = logging.getLogger("chaska.realtime")


class Hub:
    def __init__(self) -> None:
        self.channels: dict[str, set[WebSocket]] = defaultdict(set)
        self.loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop

    async def subscribe(self, ws: WebSocket, channel: str) -> None:
        self.channels[channel].add(ws)

    async def unsubscribe_all(self, ws: WebSocket) -> None:
        for subs in self.channels.values():
            subs.discard(ws)

    async def _broadcast(self, channel: str, message: dict[str, Any]) -> None:
        text = json.dumps({"channel": channel, **message}, default=str)
        dead = []
        for ws in list(self.channels.get(channel, ())):
            try:
                await ws.send_text(text)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.channels[channel].discard(ws)

    def publish(self, channel: str, message: dict[str, Any]) -> None:
        """Thread-safe: callable from sync route handlers running in the thread-pool."""
        loop = self.loop
        if loop is None or loop.is_closed() or not self.channels.get(channel):
            return
        try:
            asyncio.run_coroutine_threadsafe(self._broadcast(channel, message), loop)
        except Exception:  # pragma: no cover
            log.exception("publish failed")


hub = Hub()


def publish_after_commit(db: Session, channel: str, message: dict[str, Any]) -> None:
    db.info.setdefault("after_commit_events", []).append((channel, message))


@event.listens_for(Session, "after_commit")
def _flush_events(session: Session) -> None:
    events = session.info.pop("after_commit_events", None)
    if events:
        for channel, message in events:
            hub.publish(channel, message)


@event.listens_for(Session, "after_rollback")
def _drop_events(session: Session) -> None:
    session.info.pop("after_commit_events", None)
