"""Shared router helpers."""
from __future__ import annotations

import uuid
from typing import Any, Sequence

from fastapi import Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import bad_request, not_found
from app.models import Address, Restaurant, User


def parse_uuid(value: str | uuid.UUID, what: str = "id") -> uuid.UUID:
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except (ValueError, AttributeError):
        raise not_found(f"That {what} doesn't exist.", "not_found")


def page_response(items: Sequence[Any], total: int, page: int, size: int) -> dict:
    return {"items": list(items), "total": total, "page": page, "page_size": size, "has_more": page * size < total}


def paged(db: Session, stmt, page: int, size: int):
    """Run a SELECT with a COUNT + LIMIT/OFFSET; returns (rows, total)."""
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = db.scalars(stmt.limit(size).offset((page - 1) * size)).unique().all()
    return rows, total


class Pager:
    def __init__(self, page: int = Query(1, ge=1, le=10000), page_size: int = Query(20, ge=1, le=100)):
        self.page, self.size = page, page_size


def resolve_location(db: Session, user: User | None, lat: float | None, lng: float | None, address_id: str | None = None) -> tuple[float, float, Address | None]:
    if address_id and user:
        a = db.get(Address, parse_uuid(address_id, "address"))
        if a and a.user_id == user.id:
            return a.lat, a.lng, a
        raise not_found("Address not found.", "address_not_found")
    if lat is not None and lng is not None:
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            raise bad_request("invalid_location", "Invalid location coordinates.")
        return lat, lng, None
    if user:  # no explicit location → the customer's default (or first) saved address
        a = db.scalar(select(Address).where(Address.user_id == user.id).order_by(Address.is_default.desc(), Address.created_at.asc()).limit(1))
        if a:
            return a.lat, a.lng, a
    return settings.default_lat, settings.default_lng, None


def find_restaurant(db: Session, ref: str) -> Restaurant:
    try:
        rid = uuid.UUID(ref)
        r = db.get(Restaurant, rid)
    except ValueError:
        r = db.scalar(select(Restaurant).where(Restaurant.slug == ref))
    if not r:
        raise not_found("We couldn't find that restaurant.", "restaurant_not_found")
    return r
