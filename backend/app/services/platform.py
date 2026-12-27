"""Platform-wide business settings (admin editable) with safe defaults."""
from __future__ import annotations

import copy
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import PlatformSetting

DEFAULTS: dict[str, dict[str, Any]] = {
    "fees": {
        "base_delivery_fee": 25,
        "per_km_fee": 8,
        "free_km": 2.0,
        "free_delivery_above": 499,
        "platform_fee": 5,
        "max_delivery_km": 12,
        "road_factor": 1.3,
    },
    "tax": {"food_gst_pct": 5, "service_gst_pct": 18},
    "commission": {"default_pct": 18},
    "foodcoins": {
        "coin_value_inr": 0.5,
        "earn_per_100": 5,
        "max_redeem_pct": 20,
        "max_redeem_coins": 200,
        "review_bonus": 10,
        "photo_review_bonus": 10,
        "referral_bonus": 100,
        "welcome_bonus": 50,
        "first_order_bonus": 25,
        "group_organizer_bonus": 15,
        "group_member_bonus": 10,
    },
    "delivery": {
        "base_pay": 25,
        "per_km_pay": 7,
        "min_pay": 35,
        "peak_bonus": 15,
        "offer_timeout_sec": 90,
        "daily_incentive_target": 10,
        "daily_incentive_amount": 100,
        "avg_speed_kmh": 18,
        "min_withdrawal": 100,
    },
    "platform": {"maintenance": False, "support_phone": "+91 98765 43210", "support_email": "help@chaska.example", "tagline": "Your Craving. Your Budget. Your Choice."},
}


def get_all(db: Session) -> dict[str, dict[str, Any]]:
    merged = copy.deepcopy(DEFAULTS)
    for row in db.scalars(select(PlatformSetting)):
        if row.key in merged and isinstance(row.value, dict):
            merged[row.key].update(row.value)
        else:
            merged[row.key] = row.value
    return merged


def get_group(db: Session, key: str) -> dict[str, Any]:
    return get_all(db)[key]


def set_group(db: Session, key: str, value: dict[str, Any], admin_id=None) -> dict[str, Any]:
    if key not in DEFAULTS:
        raise KeyError(key)
    current = get_group(db, key)
    for k, v in value.items():
        if k in DEFAULTS[key]:
            default = DEFAULTS[key][k]
            if isinstance(default, bool):
                current[k] = bool(v)
            elif isinstance(default, (int, float)):
                if isinstance(v, bool):
                    current[k] = default
                else:
                    n = float(v)  # keep fractions (e.g. 2.5% GST) — don't truncate to the default's int type
                    current[k] = int(n) if n.is_integer() else round(n, 4)
            else:
                current[k] = str(v)
    row = db.get(PlatformSetting, key)
    if row:
        row.value = current
        row.updated_by = admin_id
    else:
        db.add(PlatformSetting(key=key, value=current, updated_by=admin_id))
    db.flush()
    return current


def D(v: Any) -> Decimal:
    return Decimal(str(v))


def ensure_accepting_orders(db) -> None:
    """Maintenance mode (Admin → Settings → Platform) pauses new checkouts; browsing and existing orders keep working."""
    if get_group(db, "platform").get("maintenance"):
        from app.core.errors import unavailable

        raise unavailable("maintenance", "Chaska is taking a short break for maintenance and isn’t accepting new orders right now. Your cart is safe — please try again in a little while.")
