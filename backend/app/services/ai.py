"""Chaska AI: Gemini abstraction + deterministic rule engine.

The catalogue search, budget maths and prices ALWAYS come from the database (never from the model) – Gemini is only used to
(1) understand messy / Hinglish requests and (2) phrase the explanation. Without a key the rule engine answers on its own
("chaska-rules" engine), so every flow works in demo mode.
"""
from __future__ import annotations

import base64
import json
import logging
import re
from copy import deepcopy
from typing import Protocol

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import unavailable
from app.db.base import utcnow
from app.models import Order, User
from app.services import meal_planner, orders as order_svc, search
from app.services.catalog import ist_now
from app.services.nlp import ParsedQuery, parse_query

log = logging.getLogger("chaska.ai")

ALLERGY_NOTE = "Always verify ingredients with the restaurant. Chaska can't guarantee any dish is allergy-safe — allergen info is declared by restaurants and may be incomplete."
MEDICAL_NOTE = "I can't give medical or dietary-treatment advice. For health conditions, please check with a doctor or dietitian — I can only filter by what restaurants declare."
SYSTEM_PROMPT = (
    "You are Chaska AI, a friendly food-ordering assistant for an Indian food delivery app. "
    "Use ONLY the facts in DATA. Never invent dishes, prices or restaurants. "
    "Never claim a dish is medically beneficial, safe for a condition, or guaranteed allergy-safe. "
    "Reply in the user's language style (English, Hindi or Hinglish), max 70 words, warm and concise, no markdown lists."
)


class LLM(Protocol):
    available: bool

    def generate(self, prompt: str, *, system: str = "", json_mode: bool = False, temperature: float = 0.3) -> str: ...
    def transcribe(self, audio: bytes, mime: str) -> str: ...


class NullLLM:
    available = False

    def generate(self, prompt, *, system="", json_mode=False, temperature=0.3):
        raise unavailable("ai_not_configured", "Gemini isn't configured.")

    def transcribe(self, audio, mime):
        raise unavailable("voice_transcription_unavailable", "Server-side voice transcription needs a Gemini API key. Your browser's built-in speech recognition is used instead.")


class GeminiLLM:
    available = True
    base = "https://generativelanguage.googleapis.com/v1beta/models"

    def _call(self, parts: list[dict], system: str = "", json_mode: bool = False, temperature: float = 0.3) -> str:
        body: dict = {"contents": [{"role": "user", "parts": parts}], "generationConfig": {"temperature": temperature, "maxOutputTokens": 512}}
        if system:
            body["systemInstruction"] = {"parts": [{"text": system}]}
        if json_mode:
            body["generationConfig"]["responseMimeType"] = "application/json"
        r = httpx.post(f"{self.base}/{settings.gemini_model}:generateContent", headers={"x-goog-api-key": settings.gemini_api_key}, json=body, timeout=15)
        r.raise_for_status()
        data = r.json()
        return "".join(p.get("text", "") for p in data["candidates"][0]["content"]["parts"]).strip()

    def generate(self, prompt, *, system="", json_mode=False, temperature=0.3):
        return self._call([{"text": prompt}], system, json_mode, temperature)

    def transcribe(self, audio, mime):
        parts = [{"text": "Transcribe this short food-ordering voice request verbatim. Output only the transcript."}, {"inline_data": {"mime_type": mime, "data": base64.b64encode(audio).decode()}}]
        return self._call(parts, temperature=0.0)


def get_llm() -> LLM:
    return GeminiLLM() if settings.gemini_api_key else NullLLM()


# ------------------------------------------------------------------------------------------------ understanding
REFINE_PREFIX = re.compile(r"^(make it|but|also|and|add|cheaper|cheap|without|instead|more|less|only|what about|how about|can you|show|no |not |with |under|below|for \d|for (one|two|three|four))", re.I)


def _refine_with_llm(llm: LLM, pq: ParsedQuery, message: str) -> ParsedQuery:
    prompt = (
        "Extract food-order constraints from the user's message as JSON with keys: "
        'budget_max (int|null), people (int|null), diet ("veg"|"non_veg"|"vegan"|"egg"|null), spice ("mild"|"medium"|"hot"|null), '
        'cuisines (string[]), cravings (subset of ["spicy","sweet","crispy","healthy","comfort","high_protein","breakfast","late_night"]), '
        'meal_type ("breakfast"|"lunch"|"snack"|"dinner"|"dessert"|null), allergens (string[]), terms (dish keywords string[]). '
        "Only include what the user explicitly stated. Message: " + json.dumps(message)
    )
    try:
        data = json.loads(llm.generate(prompt, json_mode=True, temperature=0.0))
    except Exception:
        log.warning("LLM refine failed; using rule parser")
        return pq
    if not isinstance(data, dict):
        return pq

    def num(v, lo, hi):
        return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and lo <= v <= hi else None

    if pq.budget_max is None:
        pq.budget_max = num(data.get("budget_max"), 30, 20000)
    if pq.people is None:
        pq.people = num(data.get("people"), 1, 20)
    if pq.diet is None and data.get("diet") in ("veg", "non_veg", "vegan", "egg"):
        pq.diet = data["diet"]
    sp = data.get("spice")
    if pq.spice_min is None and pq.spice_max is None:
        if sp == "hot":
            pq.spice_min = 3
        elif sp == "mild":
            pq.spice_max = 1
        elif sp == "medium":
            pq.spice_min = pq.spice_max = 2
    allowed = {"spicy", "sweet", "crispy", "healthy", "comfort", "high_protein", "breakfast", "late_night"}
    for c in data.get("cravings") or []:
        if c in allowed and c not in pq.cravings:
            pq.cravings.append(c)
    if not pq.meal_type and data.get("meal_type") in ("breakfast", "lunch", "snack", "dinner", "dessert"):
        pq.meal_type = data["meal_type"]
    for a in data.get("allergens") or []:
        if isinstance(a, str) and a.lower() not in pq.allergens and len(a) < 24:
            pq.allergens.append(a.lower())
    if not pq.terms:
        pq.terms = [t.lower() for t in (data.get("terms") or []) if isinstance(t, str) and 2 < len(t) < 24][:4]
    return pq


def _merge_context(prev: dict | None, pq: ParsedQuery, message: str) -> ParsedQuery:
    if not prev or not REFINE_PREFIX.match(message.strip()) or len(message.split()) > 9:
        return pq
    base = ParsedQuery(**{k: v for k, v in prev.items() if k in ParsedQuery.__dataclass_fields__})
    base.raw = message
    for f in ("budget_max", "budget_min", "people", "diet", "spice_min", "spice_max", "meal_type", "max_eta", "max_distance", "min_rating", "sort"):
        v = getattr(pq, f)
        if v is not None:
            setattr(base, f, v)
    if pq.jain:
        base.jain = True
    for f in ("cravings", "cuisines", "allergens"):
        for v in getattr(pq, f):
            if v not in getattr(base, f):
                getattr(base, f).append(v)
    if pq.terms:
        base.terms = pq.terms
    if re.search(r"\bcheaper|cheap|sasta\b", message, re.I) and base.budget_max:
        base.budget_max = int(base.budget_max * 0.8)
    base.intent = "food"
    return base


# ------------------------------------------------------------------------------------------------ replies
def _budget_phrase(pq: ParsedQuery) -> str:
    bits = []
    if pq.budget_max:
        bits.append(f"under ₹{pq.budget_max} (total payable)")
    if pq.people:
        bits.append(f"for {pq.people}")
    return (" " + " ".join(bits)) if bits else ""


def _template_reply(plan: dict, pq: ParsedQuery) -> str:
    opts, near = plan["options"], plan["near_misses"]
    if opts:
        top = opts[0]
        line = ", ".join(f"{l['quantity']}× {l['name']}" for l in top["lines"])
        s = f"Here {'are ' + str(len(opts)) + ' options' if len(opts) > 1 else 'is 1 option'}{_budget_phrase(pq)}."
        s += f" My top pick is {top['restaurant']['name']}: {line} for ₹{top['pricing']['total']:.0f} all-in (food, delivery & taxes), arriving in about {top['eta_min']} min."
        if len(opts) > 1:
            s += " The others trade a little price for different tastes — compare below."
        return s
    if near:
        n = near[0]
        return f"Nothing fits{_budget_phrase(pq)} exactly. The closest is {n['restaurant']['name']} at ₹{n['pricing']['total']:.0f} (₹{n['over_by']:.0f} over). You could raise the budget a little, or relax a filter like spice or cuisine."
    return "I couldn't find a matching meal right now. Try loosening a filter (spice, cuisine or budget) or ask for something different — I can also suggest what's popular near you."


def _llm_reply(llm: LLM, message: str, plan: dict, pq: ParsedQuery) -> str | None:
    if not llm.available:
        return None
    data = {
        "budget": plan["budget"],
        "people": plan["people"],
        "options": [
            {"restaurant": o["restaurant"]["name"], "items": [f"{l['quantity']}x {l['name']}" for l in o["lines"]], "total_payable_inr": o["pricing"]["total"], "eta_min": o["eta_min"], "rating": o["rating"], "why": o["why"]}
            for o in (plan["options"] or plan["near_misses"])
        ],
        "fits_budget": bool(plan["options"]),
        "preferences_used": plan["used_preferences"],
    }
    try:
        text = llm.generate(f"User message: {json.dumps(message)}\nDATA: {json.dumps(data)}\nWrite the reply.", system=SYSTEM_PROMPT, temperature=0.4)
    except Exception:
        log.warning("LLM reply failed; using template")
        return None
    text = re.sub(r"\*\*|__|`", "", text).strip()
    if re.search(r"allergy[\s-]?safe|guarantee|cure|treat(s|ment)|diabet", text, re.I):
        return None  # refuse to surface risky claims; fall back to the deterministic template
    return text[:600] or None


def _order_status_reply(db: Session, user: User | None) -> tuple[str, dict | None]:
    if not user:
        return "Sign in and I can check your latest order for you.", None
    o = db.scalar(select(Order).where(Order.customer_id == user.id, Order.status.in_(order_svc.ACTIVE)).order_by(Order.created_at.desc()))
    if not o:
        return "You don't have an active order right now. Want me to find something tasty?", None
    eta = order_svc.eta_remaining(o)
    txt = f"Order {o.order_number} from {o.restaurant.name} is '{order_svc.STATUS_LABEL[o.status]}'" + (f" — about {eta} min to go." if eta is not None else ".")
    return txt, {"order_id": str(o.id)}


def follow_ups(pq: ParsedQuery, plan: dict | None) -> list[str]:
    out = []
    if plan and plan["options"]:
        if not pq.diet:
            out.append("Make it vegetarian")
        out.append("Show cheaper options")
        if not pq.spice_min:
            out.append("Make it spicy")
        if "sweet" not in pq.cravings:
            out.append("Add something sweet")
    else:
        out += ["Show popular dishes near me", "Healthy dinner for 2", "Something sweet under ₹200"]
    return out[:4]


def chat(db: Session, user: User | None, message: str, *, lat: float | None, lng: float | None, context: dict | None = None) -> dict:
    llm = get_llm()
    engine = "gemini" if llm.available else "chaska-rules"
    ctx = search.build_ctx(db, user, lat, lng)
    pq = parse_query(message)
    pq = _merge_context(context, pq, message)
    base = {"engine": engine, "options": [], "near_misses": [], "understood": [], "used_preferences": [], "safety_notes": [], "follow_ups": [], "context": None, "order": None}

    if pq.intent == "greeting":
        name = (user.profile.full_name.split()[0] if user and user.profile and user.profile.full_name else "there")
        h = ist_now().hour
        part = "Good morning" if h < 12 else "Good afternoon" if h < 17 else "Good evening"
        return {**base, "intent": "greeting", "reply": f"{part}, {name}! Tell me your craving, budget and headcount — e.g. “₹300, spicy veg for two” — and I'll build the meal.", "follow_ups": ["₹300 spicy veg for two", "Healthy dinner for 2", "Something sweet after dinner", "Best biryani near me"]}
    if pq.intent == "help":
        return {**base, "intent": "help", "reply": "I can turn a craving into an order: give me a budget, headcount, diet, spice level or cuisine and I'll compare real menus near you with the exact total payable. I can also check on your active order.", "follow_ups": ["₹250 under 30 minutes", "High protein lunch", "Where is my order?"]}
    if pq.intent == "order_status":
        txt, order = _order_status_reply(db, user)
        return {**base, "intent": "order_status", "reply": txt, "order": order}

    if llm.available:
        pq = _refine_with_llm(llm, pq, message)
    plan = meal_planner.plan(db, pq, ctx, user=user, top_n=3)
    notes: list[str] = []
    if pq.allergens or re.search(r"allerg|intoleran|celiac|coeliac", message, re.I):
        notes.append(ALLERGY_NOTE)
    if pq.medical:
        notes.append(MEDICAL_NOTE)
    reply = _llm_reply(llm, message, plan, pq) or _template_reply(plan, pq)
    if plan["used_preferences"]:
        reply += " (Using: " + "; ".join(plan["used_preferences"]) + ". You can change these in Settings.)"
    return {
        **base,
        "intent": "food",
        "reply": reply,
        "options": plan["options"],
        "near_misses": plan["near_misses"],
        "understood": plan["understood"],
        "used_preferences": plan["used_preferences"],
        "safety_notes": notes,
        "follow_ups": follow_ups(pq, plan),
        "context": plan["parsed"],
    }


def prompt_suggestions(user: User | None, budget: int | None = None) -> list[str]:
    h = ist_now().hour
    base = ["I have ₹300 and want spicy vegetarian food for two", "Healthy dinner for 2", "Best paneer meal near me", "Something sweet after dinner", "High protein lunch under ₹250"]
    if h < 11:
        base.insert(0, "Light breakfast under ₹150")
    elif h >= 22 or h < 4:
        base.insert(0, "Late night cravings, fast delivery")
    if budget:
        base.insert(1, f"Best meal under ₹{budget}")
    return base[:6]
