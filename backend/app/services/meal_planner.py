"""Smart Budget Mode + AI meal planning.

Builds real, orderable meal combinations from live catalogue data and prices them with the *same* pricing engine
used at checkout – so "under ₹300" always means TOTAL PAYABLE (food + delivery + taxes − discounts), never just food price.
"""
from __future__ import annotations

import itertools
import math
from copy import deepcopy
from decimal import Decimal

from sqlalchemy.orm import Session

from app.models import FoodItem, User
from app.services import catalog, pricing, search
from app.services.catalog import is_open, is_veg
from app.services.nlp import ParsedQuery

COMPANION_SECTIONS = {"breads", "sides", "rice & breads", "accompaniments", "drinks", "beverages", "rice", "sides & breads", "bread basket"}
SPICE_LABEL = {0: "No spice", 1: "Mild", 2: "Medium", 3: "Hot", 4: "Extreme"}


def apply_preferences(db: Session, user: User | None, pq: ParsedQuery, ctx: search.SearchCtx) -> list[str]:
    """Fill gaps in the query from *explicit* saved preferences only, and report exactly what was used."""
    used: list[str] = []
    prefs = ctx.prefs
    if not (user and prefs and ctx.personalize):
        return used
    if pq.diet is None and prefs.diet in ("veg", "vegan"):
        pq.diet = prefs.diet
        used.append("Vegan (from your preferences)" if prefs.diet == "vegan" else "Vegetarian (from your preferences)")
    if prefs.jain and not pq.jain:
        pq.jain = True
        used.append("Jain-friendly (from your preferences)")
    for a in prefs.allergies or []:
        al = str(a).strip().lower()
        for canon in ("peanut", "nuts", "dairy", "gluten", "egg", "soy", "shellfish", "sesame"):
            if canon in al and canon not in pq.allergens:
                pq.allergens.append(canon)
                used.append(f"Avoiding {canon} (from your preferences)")
    if pq.budget_max is None and prefs.default_budget and (pq.people or 1) <= 1:  # a saved solo budget shouldn't cap a party of four
        pq.budget_max = prefs.default_budget
        used.append(f"Budget ₹{prefs.default_budget} (your default)")
    return used


def _companions(items: list[FoodItem], pq: ParsedQuery, ctx: search.SearchCtx, budget: int | None) -> list[FoodItem]:
    out = []
    for it in items:
        sec = (it.section.name if it.section else "").lower()
        if sec not in COMPANION_SECTIONS or not it.is_available:
            continue
        if not search.diet_ok(it, it.restaurant, pq) or not search.allergen_ok(it, pq):
            continue
        if it.stock_qty is not None and it.stock_qty <= 0:
            continue
        if budget and float(it.price) > budget * 0.3:
            continue
        out.append(it)
    out.sort(key=lambda i: (-(i.order_count or 0), float(i.price)))
    return out[:3]


def plan(
    db: Session,
    pq: ParsedQuery,
    ctx: search.SearchCtx,
    *,
    user: User | None = None,
    top_n: int = 3,
    apply_prefs: bool = True,
    catalogue: list[FoodItem] | None = None,
) -> dict:
    pq = deepcopy(pq)
    used = apply_preferences(db, user, pq, ctx) if apply_prefs else []
    budget = pq.budget_max
    people = max(1, pq.people or 1)

    dish_pq = deepcopy(pq)
    dish_pq.people = None  # combos handle headcount; per-dish cap is the budget
    all_items = catalogue if catalogue is not None else search._load_items(db)
    by_rest_all: dict[str, list[FoodItem]] = {}
    for it in all_items:
        by_rest_all.setdefault(str(it.restaurant_id), []).append(it)

    ranked = search.search_dishes(db, dish_pq, ctx, sort="recommended", items=all_items)
    by_rest: dict[str, list[dict]] = {}
    for row in ranked:
        r = row["item"].restaurant
        if not is_open(r, ctx.now):
            continue
        if pq.terms and not search.item_level_match(row["item"], pq.terms):
            continue  # "biryani" must match a biryani dish, not just a restaurant called Biryani House
        # skip pure companions as "mains" unless nothing else exists
        sec = (row["item"].section.name if row["item"].section else "").lower()
        row["is_companion"] = sec in COMPANION_SECTIONS
        by_rest.setdefault(str(r.id), []).append(row)

    qctx = pricing.make_ctx(db, ctx.now)
    options: list[dict] = []
    near: list[dict] = []
    for rid, rows in by_rest.items():
        mains = [x for x in rows if not x["is_companion"]][:6] or rows[:4]
        if not mains:
            continue
        r = mains[0]["item"].restaurant
        dist = mains[0]["dist"]
        comps = _companions(by_rest_all.get(rid, []), pq, ctx, budget)
        spice = pq.spice_min if pq.spice_min is not None else None

        combos: list[list[tuple[FoodItem, int]]] = []
        for m in mains:
            q = math.ceil(people / max(m["item"].serves, 1))
            base = [(m["item"], q)]
            combos.append(base)
            for c in comps:
                combos.append(base + [(c, min(8, people if c.serves <= 1 else 1))])
        if people >= 2:
            for a, b in itertools.combinations(mains[:5], 2):
                if a["item"].serves + b["item"].serves >= people:
                    combos.append([(a["item"], 1), (b["item"], 1)])
                    for c in comps[:2]:
                        combos.append([(a["item"], 1), (b["item"], 1), (c, min(8, people if c.serves <= 1 else 1))])

        best_fit, best_any = None, None
        score_by_id = {str(x["item"].id): x["score"] for x in rows}
        for combo in combos:
            lines = []
            for it, q in combo:
                sp = None
                if it.spice_customizable and spice is not None:
                    sp = max(it.spice_level, min(4, spice))
                lines.append(pricing.fast_line(it, q, sp))
            qt = pricing.quote(db, r, lines, distance_km=dist, ctx=qctx, now=ctx.now)
            serves = sum(it.serves * q for it, q in combo if (it.section.name if it.section else "").lower() not in COMPANION_SECTIONS)
            main_scores = [score_by_id.get(str(it.id), 0) for it, _ in combo]
            base_score = sum(main_scores) / len(main_scores)
            comp_bonus = 0.8 if any((it.section.name if it.section else "").lower() in COMPANION_SECTIONS for it, _ in combo) else 0
            fits = budget is None or qt.total <= budget
            use = (float(qt.total) / budget) if budget else 0.5
            combo_score = base_score + comp_bonus + (1.6 * min(use, 1.0) if fits else 0) + (0.4 if serves >= people else -1.5)
            cand = {"combo": combo, "quote": qt, "score": combo_score, "serves": serves}
            if fits:
                if best_fit is None or cand["score"] > best_fit["score"]:
                    best_fit = cand
            if best_any is None or float(qt.total) < float(best_any["quote"].total):
                best_any = cand
        for cand, bucket in ((best_fit, options), (best_any if not best_fit else None, near)):
            if not cand:
                continue
            qt = cand["quote"]
            rating_bonus = (r.rating_avg or 0) * 0.6 + r.reliability_score * 1.2 - dist * 0.2 - qt.eta_min * 0.02
            bucket.append({"r": r, "cand": cand, "rank": cand["score"] + rating_bonus, "dist": dist})

    options.sort(key=lambda o: -o["rank"])
    near.sort(key=lambda o: float(o["cand"]["quote"].total))
    fees = ctx.fees

    def build(o: dict, over_budget: bool = False) -> dict:
        r, cand = o["r"], o["cand"]
        qt = cand["quote"]
        why = []
        if pq.diet == "veg":
            why.append("100% vegetarian dishes")
        elif pq.diet == "vegan":
            why.append("Vegan dishes")
        if pq.jain:
            why.append("Jain-friendly options")
        if pq.spice_min and pq.spice_min >= 3:
            why.append("Matches your spicy request")
        for c in pq.cravings:
            if c != "spicy":
                why.append(f"Tagged {c.replace('_', ' ')}")
        if pq.cuisines:
            why.append(f"{', '.join(pq.cuisines)} cuisine")
        why.append(f"Serves {cand['serves']}" + (f" (you asked for {people})" if pq.people else ""))
        if budget and not over_budget:
            why.append(f"₹{int(budget - float(qt.total))} under your ₹{budget} budget" if float(qt.total) < budget else "Right on budget")
        if qt.offer_title:
            why.append(f"Offer applied: {qt.offer_title}")
        if float(qt.delivery_fee) == 0:
            why.append("Free delivery")
        if (r.rating_avg or 0) >= 4.3:
            why.append(f"Highly rated ({r.rating_avg:.1f}★)")
        return {
            "restaurant": catalog.restaurant_dict(r, lat=ctx.lat, lng=ctx.lng, fee_cfg=fees),
            "lines": [
                {
                    "food_item_id": str(l.food_item.id),
                    "name": l.food_item.name,
                    "emoji": l.food_item.emoji,
                    "is_veg": is_veg(l.food_item),
                    "quantity": l.quantity,
                    "unit_price": float(l.unit_price),
                    "line_total": float(l.line_total),
                    "spice_level": l.spice_level,
                    "spice_label": SPICE_LABEL.get(l.spice_level) if l.spice_level is not None else None,
                    "serves": l.food_item.serves,
                    "variant_id": str(l.variant.id) if l.variant else None,
                }
                for l in qt.lines
            ],
            "pricing": {
                "food_price": float(qt.subtotal),
                "offer_discount": float(qt.offer_discount),
                "offer_title": qt.offer_title,
                "delivery_fee": float(qt.delivery_fee),
                "packaging_fee": float(qt.packaging_fee),
                "platform_fee": float(qt.platform_fee),
                "taxes": float(qt.taxes),
                "total": float(qt.total),
                "savings": float(qt.savings),
            },
            "eta_min": qt.eta_min,
            "rating": round(r.rating_avg or 0, 1),
            "distance_km": round(o["dist"], 1),
            "serves": cand["serves"],
            "fits_budget": (budget is None) or float(qt.total) <= budget,
            "over_by": round(float(qt.total) - budget, 2) if budget and float(qt.total) > budget else 0,
            "budget_left": round(budget - float(qt.total), 2) if budget and float(qt.total) <= budget else 0,
            "why": why[:6],
            "cart": [{"food_item_id": str(l.food_item.id), "quantity": l.quantity, "variant_id": str(l.variant.id) if l.variant else None, "spice_level": l.spice_level} for l in qt.lines],
        }

    # distinct restaurants only
    return {
        "options": [build(o) for o in options[:top_n]],
        "near_misses": [build(o, True) for o in near[:2]] if not options else [],
        "budget": budget,
        "people": people,
        "used_preferences": used,
        "understood": pq.chips(),
        "parsed": pq.to_dict(),
    }
