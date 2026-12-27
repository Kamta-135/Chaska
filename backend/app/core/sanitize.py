"""Input sanitisation helpers used by request schemas."""
from __future__ import annotations

import re
from typing import Annotated

from pydantic import AfterValidator

_TAG_RE = re.compile(r"<[^>]*>")
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_WS_RE = re.compile(r"[ \t]+")


def clean_text(value: str | None, max_len: int = 2000) -> str | None:
    """Strip HTML tags + control characters, collapse spaces, trim and cap length."""
    if value is None:
        return None
    v = _CTRL_RE.sub("", value)
    v = _TAG_RE.sub("", v)
    v = _WS_RE.sub(" ", v).strip()
    return v[:max_len]


def _short(v: str) -> str:
    return clean_text(v, 200) or ""


def _long(v: str) -> str:
    return clean_text(v, 2000) or ""


ShortText = Annotated[str, AfterValidator(_short)]
LongText = Annotated[str, AfterValidator(_long)]


def normalize_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    digits = re.sub(r"\D", "", phone)
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) != 10:
        return None
    return digits


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.lower()).strip("-")
    return s or "item"
