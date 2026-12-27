"""Demo dataset builder (DEMO_MODE only).

Creates categories, 22 live restaurants + 4 in other approval states, ~160 dishes, 15 customers, 10 delivery partners,
~600 historical orders with payments/assignments/reviews, live orders, offers, coupons, tickets, refunds and payouts.
All accounts share the documented dev-only password (see README). Nothing here is used when DEMO_MODE=false.
"""
from __future__ import annotations

import random
import re
import uuid
import zlib
from datetime import datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import hash_password, random_code
from app.db.base import utcnow
from app.models import (
    Address, Coupon, CouponUsage, DeliveryAssignment, DeliveryPartner, Favorite, FoodAddon, FoodCategory, FoodItem, FoodItemAddon, FoodItemVariant,
    GroupOrder, GroupOrderItem, GroupOrderMember, Notification, Offer, Order, OrderItem, OrderStatusHistory, Payment, PaymentMethod, PayoutRequest, Refund,
    Restaurant, RestaurantCategory, RestaurantDocument, RestaurantStaff, Review, SearchHistory, SupportMessage, SupportTicket, User, UserPreference, WalletTransaction,
)
from app.seed import data as D
from app.services import accounts, catalog, engagement, foodcoins
from app.services.maps import GAZETTEER, road_km
from app.services.pricing import q2

DEMO_PASSWORD = "Demo@1234"
IST = catalog.IST
CAT_CUISINE = {"biryani": "Biryani", "pizza": "Italian", "burgers": "American", "north-indian": "North Indian", "south-indian": "South Indian", "chinese": "Chinese", "street-food": "Street Food", "desserts": "Desserts", "beverages": "Beverages", "healthy": "Healthy", "breakfast": "Breakfast", "rolls-wraps": "Rolls & Wraps"}
REGIONAL = {"Rajasthani", "Malwa", "Punjabi", "Indori"}
MEAL_HOURS = [12, 12, 13, 13, 14, 19, 19, 20, 20, 21, 21, 22, 15, 17, 23]
WEIGHTS = {"bhawarkuan": 3.2, "palasia-pizza": 2.2, "burger-lab": 2.0, "saket-kebab": 1.6, "dragon-bowl": 1.6, "sarafa": 1.5, "dosa-corner": 1.3, "rajwada-thali": 1.2, "roll-republic": 1.2, "indori-namkeen": 0.7, "juice-junction": 0.7, "silicon-subs": 0.8, "egg-cellent": 0.8, "momo-point": 1.0}
PLACES = {p.name: p for p in GAZETTEER}


def _pdf(title: str) -> bytes:
    text = f"BT /F1 18 Tf 60 720 Td ({title}) Tj ET BT /F1 11 Tf 60 690 Td (Sample compliance document for the Chaska demo - not a real certificate.) Tj ET"
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", f"<< /Length {len(text)} >>\nstream\n{text}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offsets = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{off:010d} 00000 n \n" for off in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF"
    return out.encode("latin-1")


def _allergens(name: str, desc: str, diet: str) -> list[str]:
    t = f"{name} {desc}".lower()
    out = set()
    if re.search(r"paneer|cheese|butter|cream|milk|rabri|kulfi|lassi|curd|yoghurt|ice cream|shrikhand|malai|phirni|ghee|mozzarella|paneer", t):
        out.add("dairy")
    if re.search(r"naan|roti|paratha|pizza|pasta|burger|bread|roll|wrap|noodles|momo|kachori|samosa|puri|bhature|kulcha|waffle|pancake|toast|sandwich|sub|croissant|lasagna|penne|cake|brownie|bafla|baati|vada|maggi|nuggets|sticks", t):
        out.add("gluten")
    if diet == "egg" or re.search(r"\begg|omelette|mayo|brownie|cake|tiramisu", t):
        out.add("egg")
    if re.search(r"peanut|sabudana|satay", t):
        out.add("peanut")
    if re.search(r"cashew|korma|butter chicken|makhani|almond|pistachio|walnut|hazelnut|nutella|biryani", t):
        out.add("tree_nuts")
    if re.search(r"soy|manchurian|schezwan|noodles|hakka|fried rice|tofu|thukpa", t):
        out.add("soy")
    if re.search(r"sesame|tahini|hummus|falafel", t):
        out.add("sesame")
    return sorted(out)


def _ist(days_ago: int, hour: int, minute: int) -> datetime:
    base = utcnow().astimezone(IST).replace(hour=hour, minute=minute, second=0, microsecond=0)
    return (base - timedelta(days=days_ago)).astimezone(utcnow().tzinfo)


def seed(db: Session) -> None:
    rnd = random.Random(20260921)
    pw_hash = hash_password(DEMO_PASSWORD)
    now = utcnow()
    accounts.ensure_roles(db)

    # ------------------------------------------------------------------ categories
    cats: dict[str, FoodCategory] = {}
    for i, (slug, name, emoji, hue) in enumerate(D.CATEGORIES):
        c = FoodCategory(slug=slug, name=name, emoji=emoji, hue=hue, sort_order=i)
        db.add(c)
        cats[slug] = c
    db.flush()

    # ------------------------------------------------------------------ users
    def mk_user(email: str, name: str, role: str, phone: str | None = None, coins: bool = True) -> User:
        u = accounts.create_user(db, email=email, password=None, full_name=name, role=role, phone=phone, welcome_bonus=coins and role == "customer")
        u.password_hash, u.email_verified = pw_hash, True
        u.created_at = now - timedelta(days=rnd.randint(40, 200))
        return u

    admin = mk_user("admin@chaska.demo", "Chaska Admin", "admin", "9827000001")
    mk_user("support@chaska.demo", "Support Lead", "admin", "9827000002")
    customers: list[User] = []
    for i, name in enumerate(D.CUSTOMER_NAMES):
        email = "customer@chaska.demo" if i == 0 else f"customer{i + 1}@chaska.demo"
        customers.append(mk_user(email, name, "customer", f"98270{10001 + i}"))
    main = customers[0]
    db.flush()

    diets = ["any", "any", "veg", "non_veg", "any", "veg", "egg", "any", "non_veg", "veg", "any", "any", "veg", "non_veg", "any"]
    cuis = [["North Indian", "Chinese"], ["South Indian", "Street Food"], ["Biryani", "Mughlai"], ["Italian", "Desserts"], ["Street Food", "Burgers"]]
    for i, u in enumerate(customers):
        pref = db.get(UserPreference, u.id)
        pref.diet, pref.spice_level, pref.favorite_cuisines = diets[i], rnd.randint(2, 4), cuis[i % len(cuis)]
        pref.default_budget = rnd.choice([250, 300, 400, 500, None])
        if i == 1:
            pref.allergies = ["peanut"]
        # addresses
        for j in range(2 if i < 6 else 1):
            loc, line1, landmark = D.LOCALITY_ADDRESSES[(i + j * 3) % len(D.LOCALITY_ADDRESSES)]
            pl = PLACES[loc]
            db.add(Address(user_id=u.id, label="home" if j == 0 else "work", contact_name=u.profile.full_name, contact_phone=u.profile.phone, line1=line1, landmark=landmark, area=loc, city="Indore", state="Madhya Pradesh", pincode=pl.pincode, lat=pl.lat + rnd.uniform(-0.003, 0.003), lng=pl.lng + rnd.uniform(-0.003, 0.003), is_default=(j == 0)))
    db.flush()
    addr_of: dict[uuid.UUID, list[Address]] = {u.id: list(db.scalars(select(Address).where(Address.user_id == u.id))) for u in customers}

    db.add(PaymentMethod(user_id=main.id, type="upi", label="Aarav · UPI", details={"upi_id": "aarav@okbank"}, is_default=True))
    db.add(PaymentMethod(user_id=main.id, type="card", label="Visa •••• 4242", details={"last4": "4242", "network": "visa"}))
    main.profile.wallet_balance = Decimal("500.00")
    db.add(WalletTransaction(user_id=main.id, amount=Decimal("500.00"), type="topup", ref_id="seed", balance_after=Decimal("500.00"), note="Wallet top-up"))
    for q in ("spicy biryani under 300", "healthy dinner under 250 vegetarian", "pizza for 3 people budget 800", "late night snacks"):
        db.add(SearchHistory(user_id=main.id, query=q, result_count=rnd.randint(5, 20)))

    # ------------------------------------------------------------------ restaurants
    def build_restaurant(spec: tuple, idx: int, status: str, owner: User, items: list[tuple], docs_status: str) -> Restaurant:
        key, name, emoji, cuisines, area, p2, veg_only, local = spec[:8]
        place = PLACES.get(area, PLACES["Vijay Nagar"])
        lat, lng = place.lat + rnd.uniform(-0.004, 0.004), place.lng + rnd.uniform(-0.004, 0.004)
        r = Restaurant(
            owner_id=owner.id, slug=key, name=name, description=spec[9] if len(spec) > 12 else spec[9 if status == "approved" else 9], owner_name=owner.profile.full_name,
            phone=f"98270{20001 + idx}", email=owner.email, cuisines=cuisines, tags=spec[8] if isinstance(spec[8], list) else [], emoji=emoji, brand_hue=zlib.crc32(key.encode()) % 360,
            address_line=f"{rnd.randint(1, 120)}, {area} Main Road", area=area, city="Indore", state="Madhya Pradesh", pincode=place.pincode, lat=lat, lng=lng,
            price_for_two=p2, is_veg_only=veg_only, is_local=local, status=status, prep_time_min=20, delivery_radius_km=10.0, packaging_charge=Decimal(rnd.choice([10, 10, 15, 20])),
            commission_pct=Decimal(rnd.choice([15, 18, 18, 20, 22])), reliability_score=round(rnd.uniform(0.84, 0.98), 2),
            fssai_no=f"{rnd.randint(10**13, 10**14 - 1)}", gst_no=f"23ABCDE{rnd.randint(1000, 9999)}F1Z{rnd.randint(1, 9)}", pan_no=f"ABCDE{rnd.randint(1000, 9999)}F",
            bank_account_no=f"{rnd.randint(10**11, 10**12 - 1)}", bank_ifsc="HDFC0000123", bank_holder=name,
            created_at=now - timedelta(days=rnd.randint(70, 320)),
        )
        db.add(r)
        db.flush()
        db.add(RestaurantStaff(restaurant_id=r.id, user_id=owner.id, staff_role="owner"))
        return r

    def add_menu(r: Restaurant, items: list[tuple]) -> None:
        sections: dict[str, RestaurantCategory] = {}
        library: dict[str, FoodAddon] = {}
        for order_i, it in enumerate(items):
            name, price, diet, cat, section, desc, tags, spice, emoji = it[:9]
            extra = it[9] if len(it) > 9 else {}
            sec = sections.get(section)
            if not sec:
                sec = RestaurantCategory(restaurant_id=r.id, name=section, sort_order=len(sections))
                db.add(sec)
                db.flush()
                sections[section] = sec
            cuisine = CAT_CUISINE[cat]
            if cat == "north-indian" and r.cuisines and r.cuisines[0] in REGIONAL:
                cuisine = r.cuisines[0]
            tag_list = tags.split()
            cal = extra.get("cal") or D.CAT_CAL[cat] + rnd.randint(-60, 80)
            hi_protein = "high_protein" in tag_list or "healthy" in tag_list
            fi = FoodItem(
                restaurant_id=r.id, section_id=sec.id, food_category_id=cats[cat].id, name=name, description=desc, emoji=emoji, price=Decimal(price),
                mrp=Decimal(int(price * 1.12) // 5 * 5) if extra.get("best") else None, diet=diet, jain_available=bool(extra.get("jain")),
                spice_level=spice, spice_customizable=spice > 0 and cat in ("biryani", "north-indian", "chinese", "street-food", "rolls-wraps", "south-indian"),
                cuisine=cuisine, tags=tag_list, allergens=_allergens(name, desc, diet), serves=extra.get("serves", 2 if price >= 250 and cat in ("biryani", "north-indian", "pizza") else 1),
                calories=cal, protein_g=round(cal * (0.28 if hi_protein else 0.14) / 4, 1), carbs_g=round(cal * (0.4 if hi_protein else 0.5) / 4, 1), fat_g=round(cal * 0.3 / 9, 1),
                prep_time_min=max(6, r.prep_time_min + rnd.randint(-6, 8)), is_available=True, stock_qty=extra.get("stock"), low_stock_threshold=5,
                is_bestseller=bool(extra.get("best")), is_recommended=bool(extra.get("rec")), sort_order=order_i, created_at=r.created_at,
            )
            db.add(fi)
            db.flush()
            vk = extra.get("var")
            if vk:
                for vi, (vn, delta, default) in enumerate(D.VARIANTS[vk]):
                    d = Decimal(int(price * int(delta[1:]) / 100)) if isinstance(delta, str) else Decimal(delta)
                    db.add(FoodItemVariant(food_item_id=fi.id, name=vn, price_delta=d, calories_delta=int(d * 2), is_default=default, sort_order=vi))
            kit = extra.get("kit", D.CAT_KIT.get(cat))
            if kit and diet != "vegan_never":
                for ai, (an, ap, aveg, grp, mx) in enumerate(D.ADDON_KITS[kit]):
                    if veg_only_guard(r, aveg):
                        continue
                    key = f"{kit}:{an}"
                    if key not in library:
                        library[key] = FoodAddon(restaurant_id=r.id, name=an, price=Decimal(ap), is_veg=aveg, calories=int(ap * 3) if ap else 0)
                        db.add(library[key])
                        db.flush()
                    db.add(FoodItemAddon(food_item_id=fi.id, addon_id=library[key].id, group_name=grp, max_select=mx, is_required=False, sort_order=ai))
        db.flush()

    def veg_only_guard(r: Restaurant, addon_veg: bool) -> bool:
        return r.is_veg_only and not addon_veg

    restaurants: dict[str, Restaurant] = {}
    owners: list[User] = []
    for idx, spec in enumerate(D.RESTAURANTS):
        email = "restaurant@chaska.demo" if spec[0] == "bhawarkuan" else f"owner{idx + 1}@chaska.demo"
        owner = mk_user(email, "Imran Qureshi" if spec[0] == "bhawarkuan" else f"{spec[1]} Owner", "restaurant", f"98270{30001 + idx}")
        owners.append(owner)
        r = build_restaurant(spec[:9] + (spec[9],), idx, "approved", owner, spec[13], "verified")
        r.description = spec[9]
        r.opens_at, r.closes_at = spec[10]
        r.prep_time_min, r.min_order = spec[11], Decimal(spec[12])
        add_menu(r, spec[13])
        restaurants[spec[0]] = r
    for k in ("green-fork", "sweet-tooth", "midnight-munchies"):
        restaurants[k].created_at = now - timedelta(days=21)  # shows the "New" badge
    for idx, spec in enumerate(D.OTHER_RESTAURANTS, start=len(D.RESTAURANTS)):
        key, name, emoji, cuisines, area, p2, veg_only, local, status, desc, items = spec
        owner = mk_user(f"owner{idx + 1}@chaska.demo", f"{name} Owner", "restaurant", f"98270{30001 + idx}")
        r = build_restaurant((key, name, emoji, cuisines, area, p2, veg_only, local, ["family"], desc), idx, status, owner, items, "pending")
        r.description = desc
        r.status_note = {"rejected": "FSSAI licence image was unreadable. Please re-apply with a clear copy.", "suspended": "Suspended pending an FSSAI licence renewal.", "pending": None}[status]
        r.created_at = now - timedelta(days=rnd.randint(2, 9)) if status == "pending" else r.created_at
        add_menu(r, items)
        restaurants[key] = r
    bh = restaurants["bhawarkuan"]
    for email, name, role in (("manager@chaska.demo", "Kavita Manager", "manager"), ("kitchen@chaska.demo", "Kabir Kitchen", "kitchen")):
        u = mk_user(email, name, "restaurant", None)
        db.add(RestaurantStaff(restaurant_id=bh.id, user_id=u.id, staff_role=role))

    # compliance documents (kept in the PRIVATE store; only admins can stream them)
    try:
        from app.services.storage import get_storage

        store = get_storage()
        for r in restaurants.values():
            for dt, title in (("fssai", "FSSAI Licence"), ("gst", "GST Registration")):
                path = store.save(_pdf(f"{title} - {r.name}"), f"restaurants/{r.id}", "pdf", private=True)
                st = "verified" if r.status == "approved" else ("rejected" if r.status == "rejected" else "pending")
                db.add(RestaurantDocument(restaurant_id=r.id, doc_type=dt, storage_path=path, original_name=f"{dt}-{r.slug}.pdf", status=st, reviewed_by=admin.id if st != "pending" else None))
    except Exception:  # pragma: no cover - storage problems must never block demo seeding
        pass
    db.flush()

    live = [r for r in restaurants.values() if r.status == "approved"]
    items_of: dict[uuid.UUID, list[FoodItem]] = {r.id: list(db.scalars(select(FoodItem).where(FoodItem.restaurant_id == r.id).order_by(FoodItem.sort_order))) for r in live}

    # ------------------------------------------------------------------ coupons & offers
    def coupon(code, title, desc, kind, value, min_order=0, max_disc=None, first=False, rest=None, limit=None, per_user=1, days=60):
        db.add(Coupon(code=code, title=title, description=desc, kind=kind, value=Decimal(value), min_order=Decimal(min_order), max_discount=Decimal(max_disc) if max_disc else None, first_order_only=first, restaurant_id=rest.id if rest else None, usage_limit=limit, per_user_limit=per_user, expires_at=now + timedelta(days=days), created_by=admin.id))

    coupon("WELCOME50", "₹50 off your first order", "New to Chaska? Save ₹50 on orders above ₹199.", "flat", 50, 199, first=True)
    coupon("CHASKA20", "20% off up to ₹100", "Save 20% on orders above ₹299.", "percent", 20, 299, 100, per_user=5)
    coupon("FREEDEL", "Free delivery", "Delivery on us for orders above ₹199.", "free_delivery", 0, 199, per_user=10)
    coupon("BUDGET30", "₹30 off small orders", "Flat ₹30 off orders above ₹149.", "flat", 30, 149, per_user=10)
    coupon("WEEKEND15", "15% off weekend feast", "15% off up to ₹75 on orders above ₹249.", "percent", 15, 249, 75, per_user=4)
    coupon("BIRYANI100", "₹100 off at Bhawarkuan Biryani House", "Valid on orders above ₹599.", "flat", 100, 599, rest=bh, per_user=3)
    coupon("PIZZA75", "₹75 off at Palasia Pizza Co.", "Valid on orders above ₹499.", "flat", 75, 499, rest=restaurants["palasia-pizza"], per_user=3)
    db.add(Coupon(code="EXPIRED10", title="Old festive coupon", description="Expired sample coupon", kind="percent", value=Decimal(10), min_order=Decimal(199), expires_at=now - timedelta(days=5), is_public=False, created_by=admin.id))

    def offer(title, desc, kind, value=0, min_order=0, max_disc=None, rest=None, buy=1, get=1, item_ids=None, tf=None, tt=None, funded="restaurant"):
        db.add(Offer(restaurant_id=rest.id if rest else None, title=title, description=desc, kind=kind, value=Decimal(value), min_order=Decimal(min_order), max_discount=Decimal(max_disc) if max_disc else None, buy_qty=buy, get_qty=get, item_ids=[str(i) for i in (item_ids or [])], time_from=tf, time_to=tt, expires_at=now + timedelta(days=45), funded_by=funded, created_by=admin.id))

    offer("Lunch Saver", "15% off between 12 and 3 pm.", "time_based", 15, 199, 60, tf="12:00", tt="15:00", funded="platform")
    offer("Big Order Bonus", "₹75 off orders above ₹699.", "flat", 75, 699, funded="platform")
    egg_bir = next(i for i in items_of[bh.id] if i.name == "Egg Biryani")
    offer("Biryani Bonanza", "Buy 1 Egg Biryani, get 1 free.", "bogo", 0, 0, rest=bh, buy=1, get=1, item_ids=[egg_bir.id])
    offer("Pizza Party", "₹100 off orders above ₹599.", "flat", 100, 599, rest=restaurants["palasia-pizza"])
    offer("Burger Combo Deal", "10% off orders above ₹299.", "percent", 10, 299, 60, rest=restaurants["burger-lab"])
    offer("Chaat Night", "Free delivery above ₹149.", "free_delivery", 0, 149, rest=restaurants["sarafa"])
    offer("Green Week", "15% off healthy bowls.", "percent", 15, 249, 80, rest=restaurants["green-fork"])
    offer("Sweet Saturday", "₹50 off desserts above ₹299.", "flat", 50, 299, rest=restaurants["sweet-tooth"])
    offer("Dosa Duo", "10% off orders above ₹199.", "percent", 10, 199, 40, rest=restaurants["dosa-corner"])
    db.flush()
    rest_offers: dict[uuid.UUID, list[Offer]] = {}
    for o in db.scalars(select(Offer).where(Offer.restaurant_id.is_not(None))):
        rest_offers.setdefault(o.restaurant_id, []).append(o)
    chaska20 = db.scalar(select(Coupon).where(Coupon.code == "CHASKA20"))

    # ------------------------------------------------------------------ delivery partners
    partners: list[DeliveryPartner] = []
    statuses = ["approved"] * 7 + ["pending", "pending", "suspended"]
    for i, name in enumerate(D.PARTNER_NAMES):
        u = mk_user("delivery@chaska.demo" if i == 0 else f"delivery{i + 1}@chaska.demo", name, "delivery", f"98270{40001 + i}")
        st = statuses[i]
        loc = list(PLACES.values())[i % len(PLACES)]
        dp = DeliveryPartner(
            user_id=u.id, city="Indore", vehicle_type=["bike", "scooter", "bike", "ev", "bike", "bicycle", "scooter", "bike", "bike", "scooter"][i], vehicle_number=f"MP09 {random_code(2)} {rnd.randint(1000, 9999)}",
            licence_no=f"MP09{rnd.randint(10**10, 10**11 - 1)}", licence_verified=st in ("approved", "suspended"), id_type="aadhaar", id_number_masked=f"XXXX XXXX {rnd.randint(1000, 9999)}", id_verified=st in ("approved", "suspended"),
            upi_id=f"{name.split()[0].lower()}@okbank", bank_account_no=f"{rnd.randint(10**10, 10**11 - 1)}", bank_ifsc="SBIN0001234", status=st,
            status_note="Suspended after repeated late deliveries." if st == "suspended" else None, is_online=(i < 5), current_lat=loc.lat + rnd.uniform(-0.004, 0.004), current_lng=loc.lng + rnd.uniform(-0.004, 0.004),
            last_location_at=now, created_at=now - timedelta(days=rnd.randint(30, 200)),
        )
        db.add(dp)
        partners.append(dp)
    db.flush()
    active_partners = [p for p in partners if p.status == "approved"]

    # ------------------------------------------------------------------ historical orders
    fees = {"base_delivery_fee": 25, "per_km_fee": 8, "free_km": 2.0, "free_delivery_above": 499}
    rest_list = live
    rest_w = [WEIGHTS.get(r.slug, 0.9) for r in rest_list]
    other_customers = customers[1:]
    plan: list[User] = [main] * 32 + [rnd.choice(other_customers[:6]) for _ in range(140)] + [rnd.choice(other_customers) for _ in range(430)]
    rnd.shuffle(plan)
    used_numbers: set[str] = set()
    delivered_by_customer: dict[uuid.UUID, list[Order]] = {}
    all_delivered: list[Order] = []
    partner_stats: dict[uuid.UUID, dict] = {p.id: {"n": 0, "km": 0.0, "earn": Decimal(0)} for p in partners}
    coupon_uses = 0

    def order_number() -> str:
        while True:
            n = "CH" + random_code(6, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
            if n not in used_numbers:
                used_numbers.add(n)
                return n

    def make_lines(r: Restaurant, cust: User, n_lines: int) -> list[dict]:
        pool = [i for i in items_of[r.id] if i.is_available]
        pref = db.get(UserPreference, cust.id)
        if pref.diet == "veg":
            pool = [i for i in pool if i.diet in ("veg", "vegan")] or pool
        elif pref.diet == "egg":
            pool = [i for i in pool if i.diet != "non_veg"] or pool
        # rate items by popularity bias so bestsellers dominate
        weights = [3.0 if i.is_bestseller else 1.8 if i.is_recommended else 1.0 for i in pool]
        picked: list[FoodItem] = []
        while len(picked) < min(n_lines, len(pool)):
            c = rnd.choices(pool, weights)[0]
            if c not in picked:
                picked.append(c)
        lines = []
        for it in picked:
            variant = None
            if it.variants and rnd.random() < 0.35:
                variant = rnd.choice(it.variants)
            elif it.variants:
                variant = next((v for v in it.variants if v.is_default), it.variants[0])
            addons = []
            if it.addon_links and rnd.random() < 0.22:
                link = rnd.choice(it.addon_links)
                addons.append(link.addon)
            qty = 1 if rnd.random() < 0.72 else 2
            unit = it.price + (variant.price_delta if variant else 0) + sum((a.price for a in addons), Decimal(0))
            lines.append({"item": it, "variant": variant, "addons": addons, "qty": qty, "unit": unit, "total": q2(unit * qty), "spice": it.spice_level if it.spice_customizable else None})
        return lines

    def build_order(cust: User, r: Restaurant, placed: datetime, final: str, *, group_id=None, tip_choice=None) -> Order:
        addr = rnd.choice(addr_of[cust.id])
        n_lines = rnd.choices([1, 2, 3, 4], [30, 40, 22, 8])[0]
        lines = make_lines(r, cust, n_lines)
        subtotal = q2(sum((l["total"] for l in lines), Decimal(0)))
        dist = road_km(addr.lat, addr.lng, r.lat, r.lng)
        offer_disc, offer_title, coupon_disc, coupon_code = Decimal(0), None, Decimal(0), None
        for o in rest_offers.get(r.id, []):
            if subtotal >= o.min_order and rnd.random() < 0.55 and o.kind in ("flat", "percent"):
                offer_disc = q2(min(o.value, subtotal) if o.kind == "flat" else min(subtotal * o.value / 100, o.max_discount or subtotal))
                offer_title = o.title
                break
        nonlocal coupon_uses
        if not offer_disc and subtotal >= 299 and rnd.random() < 0.13:
            coupon_disc, coupon_code = q2(min(subtotal * Decimal("0.2"), Decimal(100))), "CHASKA20"
        after = subtotal - offer_disc - coupon_disc
        delivery = catalog.delivery_fee(fees, dist, after)
        pack, plat = r.packaging_charge, Decimal(5)
        taxes = q2((after + pack) * Decimal("0.05") + (delivery + plat) * Decimal("0.18"))
        tip = Decimal(tip_choice if tip_choice is not None else rnd.choice([0, 0, 0, 10, 20, 30]))
        total = q2(after + pack + delivery + plat + taxes + tip)
        commission = q2(max(Decimal(0), subtotal - offer_disc) * r.commission_pct / 100)
        method = rnd.choices(["upi", "card", "cod", "wallet", "netbanking"], [50, 15, 20, 5, 10])[0]
        prep = r.prep_time_min + rnd.randint(-3, 6)
        o = Order(
            id=uuid.uuid4(), order_number=order_number(), customer_id=cust.id, restaurant_id=r.id, group_order_id=group_id, status="placed",
            address={"label": addr.label, "line1": addr.line1, "line2": None, "landmark": addr.landmark, "area": addr.area, "city": "Indore", "state": "Madhya Pradesh", "pincode": addr.pincode, "lat": addr.lat, "lng": addr.lng},
            delivery_lat=addr.lat, delivery_lng=addr.lng, contact_name=cust.profile.full_name, contact_phone=cust.profile.phone or "9827000000", distance_km=round(dist, 2),
            subtotal=subtotal, offer_discount=offer_disc, coupon_discount=coupon_disc, delivery_fee=delivery, packaging_fee=pack, platform_fee=plat, taxes=taxes, tip=tip, total=total,
            coupon_code=coupon_code, offer_title=offer_title, commission_amount=commission, restaurant_payout=q2(max(Decimal(0), subtotal - offer_disc) - commission),
            payment_method=method, payment_status="paid" if method != "cod" else "cod_pending", prep_time_min=prep, eta_at=placed + timedelta(minutes=prep + 22), delivery_otp=random_code(4, "0123456789"),
            foodcoins_earned=int(subtotal / 100 * 5), placed_at=placed, created_at=placed - timedelta(minutes=1),
        )
        db.add(o)
        db.flush()  # rows below reference the order id without an ORM relationship, so the parent must exist first
        for l in lines:
            it = l["item"]
            db.add(OrderItem(order_id=o.id, food_item_id=it.id, ordered_by=cust.id, name=it.name, cuisine=it.cuisine, is_veg=it.diet in ("veg", "vegan"), quantity=l["qty"], unit_price=l["unit"], line_total=l["total"],
                             variant_name=l["variant"].name if l["variant"] and not l["variant"].is_default else (l["variant"].name if l["variant"] else None), spice_level=l["spice"],
                             addons=[{"id": str(a.id), "name": a.name, "price": float(a.price)} for a in l["addons"]], tags=list(it.tags or [])))
        if coupon_code:
            coupon_uses += 1
            chaska20.used_count += 1
            db.add(CouponUsage(coupon_id=chaska20.id, user_id=cust.id, order_id=o.id, discount=coupon_disc, created_at=placed))
        return o

    def history(o: Order, steps: list[tuple[str, datetime, str]]) -> None:
        for st, at, role in steps:
            db.add(OrderStatusHistory(order_id=o.id, status=st, note=None, actor_role=role, created_at=at))

    def pay(o: Order, status: str) -> Payment | None:
        if o.payment_method == "cod":
            p = Payment(order_id=o.id, user_id=o.customer_id, provider="cod", method="cod", amount=o.total, status="captured" if status == "delivered" else "pending", created_at=o.created_at)
        else:
            prov = "wallet" if o.payment_method == "wallet" else "mock"
            p = Payment(order_id=o.id, user_id=o.customer_id, provider=prov, method=o.payment_method, amount=o.total, status="captured", provider_order_id=None if prov == "wallet" else f"mock_order_{random_code(12)}", provider_payment_id=f"{prov}_pay_{random_code(12)}", created_at=o.created_at)
        db.add(p)
        return p

    n_orders = 0
    for cust in plan:
        r = rnd.choices(rest_list, rest_w)[0] if cust is not main else rnd.choice(rest_list)
        days_ago = min(44, int(rnd.expovariate(1 / 15)))
        hour = rnd.choice(MEAL_HOURS)
        placed = _ist(days_ago, hour, rnd.randint(0, 59)) if days_ago else _ist(1, hour, rnd.randint(0, 59))
        if placed > now - timedelta(hours=3):
            placed -= timedelta(days=1)
        roll = rnd.random()
        final = "delivered" if roll < 0.9 else ("cancelled" if roll < 0.96 else "rejected")
        o = build_order(cust, r, placed, final)
        acc = placed + timedelta(minutes=rnd.randint(1, 4))
        if final == "delivered":
            prep_done = acc + timedelta(minutes=o.prep_time_min + rnd.randint(-2, 6))
            picked = prep_done + timedelta(minutes=rnd.randint(2, 7))
            deliv = picked + timedelta(minutes=max(6, int(o.distance_km / 18 * 60) + rnd.randint(2, 9)))
            o.status, o.accepted_at, o.preparing_at, o.ready_at, o.picked_up_at, o.delivered_at = "delivered", acc, acc + timedelta(minutes=1), prep_done, picked, deliv
            if o.payment_method == "cod":
                o.payment_status = "paid"
            partner = rnd.choice(active_partners)
            o.partner_id = partner.id
            pick_km = round(rnd.uniform(0.6, 3.5), 1)
            base = max(Decimal(35), Decimal(25) + Decimal(7) * Decimal(str(pick_km + o.distance_km)))
            peak = Decimal(15) if placed.astimezone(IST).hour in (12, 13, 19, 20, 21) else Decimal(0)
            db.add(DeliveryAssignment(order_id=o.id, partner_id=partner.id, status="delivered", pickup_distance_km=pick_km, drop_distance_km=round(o.distance_km, 1), earning=q2(base), tip=o.tip, bonus=peak, offered_at=prep_done - timedelta(minutes=8),
                                      accepted_at=prep_done - timedelta(minutes=7), arrived_restaurant_at=prep_done, picked_up_at=picked, arrived_customer_at=deliv - timedelta(minutes=1), delivered_at=deliv))
            ps = partner_stats[partner.id]
            ps["n"] += 1
            ps["km"] += pick_km + o.distance_km
            ps["earn"] += q2(base) + o.tip + peak
            history(o, [("placed", placed, "system"), ("accepted", acc, "restaurant"), ("preparing", acc + timedelta(minutes=1), "restaurant"), ("ready", prep_done, "restaurant"), ("picked_up", picked, "delivery"), ("near_you", deliv - timedelta(minutes=2), "system"), ("delivered", deliv, "delivery")])
            pay(o, "delivered")
            delivered_by_customer.setdefault(cust.id, []).append(o)
            all_delivered.append(o)
        else:
            o.status = final
            o.cancelled_at = acc
            o.cancelled_by = "restaurant" if final == "rejected" else rnd.choice(["customer", "restaurant"])
            o.cancel_reason = "Item unavailable" if final == "rejected" else rnd.choice(["Changed my mind", "Ordered by mistake", "Taking too long", "Kitchen closed early"])
            history(o, [("placed", placed, "system"), (final, acc, "restaurant" if final == "rejected" or o.cancelled_by == "restaurant" else "customer")])
            p = pay(o, final)
            if o.payment_method != "cod":
                p.status = "refunded"
                o.payment_status = "refunded"
                db.add(Refund(order_id=o.id, payment_id=p.id, user_id=cust.id, amount=o.total, reason=o.cancel_reason, status="completed", destination="wallet" if o.payment_method == "wallet" else "source", provider_refund_id=f"mock_rfnd_{random_code(10)}", created_at=acc, completed_at=acc + timedelta(minutes=2)))
            else:
                o.payment_status = "pending"
        n_orders += 1
        if n_orders % 80 == 0:
            db.flush()
    db.flush()

    # partner counters & wallets (earnings not yet withdrawn)
    for p in partners:
        s = partner_stats[p.id]
        p.total_deliveries, p.total_distance_km = s["n"], round(s["km"], 1)
        p.wallet_balance = q2(s["earn"] * Decimal("0.3"))
        p.rating_avg, p.rating_count = round(rnd.uniform(4.3, 4.9), 2), s["n"] // 2

    # ------------------------------------------------------------------ reviews (~45% of delivered)
    flagged = 0
    dish_ratings: dict[uuid.UUID, list[int]] = {}
    for o in all_delivered:
        if rnd.random() > 0.46:
            continue
        overall = rnd.choices([5, 4, 3, 2, 1], [46, 32, 13, 6, 3])[0]
        rd = lambda base: max(1, min(5, base + rnd.choice([-1, 0, 0, 0, 1])))  # noqa: E731
        created = o.delivered_at + timedelta(hours=rnd.randint(1, 40))
        if created > now:
            continue
        resp = None
        if (overall >= 4 and rnd.random() < 0.35) or (overall <= 3 and rnd.random() < 0.6):
            resp = rnd.choice(D.RESPONSES[:2] if overall >= 4 else D.RESPONSES[2:])
        status = "published"
        if overall == 1 and flagged < 2:
            status, flagged = "flagged", flagged + 1
        db.add(Review(order_id=o.id, customer_id=o.customer_id, restaurant_id=o.restaurant_id, partner_id=o.partner_id, rating_food=rd(overall), rating_packaging=rd(overall), rating_restaurant=overall, rating_delivery=rd(overall), rating_overall=overall,
                      comment=rnd.choice(D.REVIEW_TEXT[overall]), restaurant_response=resp, responded_at=created + timedelta(hours=3) if resp else None, status=status, created_at=created))
        for it in o.items:
            if it.food_item_id:
                dish_ratings.setdefault(it.food_item_id, []).append(overall)
    db.flush()
    hidden = db.scalar(select(Review).where(Review.rating_overall == 2, Review.status == "published"))
    if hidden:
        hidden.status, hidden.moderation_note, hidden.moderated_by = "hidden", "Contained abusive language.", admin.id
    for r in live:
        catalog.recompute_restaurant_rating(db, r.id)
    for fid, rs in dish_ratings.items():
        db.get(FoodItem, fid).rating_avg = round(sum(rs) / len(rs), 2)
    # order counts (trending & bestseller signals)
    counts = dict(db.execute(select(OrderItem.food_item_id, func.sum(OrderItem.quantity)).join(Order, Order.id == OrderItem.order_id).where(Order.status == "delivered").group_by(OrderItem.food_item_id)).all())
    for fid, n in counts.items():
        if fid:
            db.get(FoodItem, fid).order_count = int(n)
    for p in partners:
        pr = [rv.rating_delivery for rv in db.scalars(select(Review).where(Review.partner_id == p.id)) if rv.rating_delivery]
        if pr:
            p.rating_avg, p.rating_count = round(sum(pr) / len(pr), 2), len(pr)

    # ------------------------------------------------------------------ FoodCoins for the first few customers (from their history)
    for c in customers[:4]:
        for o in delivered_by_customer.get(c.id, []):
            foodcoins.credit(db, c.id, o.foodcoins_earned, "order", f"Earned on order {o.order_number}", str(o.id))
    foodcoins.credit(db, main.id, 25, "review", "Thanks for reviewing", None)
    db.flush()

    # ------------------------------------------------------------------ a delivered group order + an open one
    pz = restaurants["palasia-pizza"]
    pz_items = items_of[pz.id]
    g_members = customers[:3]
    grp = GroupOrder(code="PIZZA1", organizer_id=main.id, restaurant_id=pz.id, title="Friday pizza night", per_person_budget=Decimal(400), deadline_at=now - timedelta(days=9), status="delivered", payment_mode="individual", address={"line1": "B-204, Sky Residency", "lat": PLACES["Vijay Nagar"].lat, "lng": PLACES["Vijay Nagar"].lng})
    db.add(grp)
    db.flush()
    gmembers = []
    for c in g_members:
        m = GroupOrderMember(group_order_id=grp.id, user_id=c.id, display_name=c.profile.full_name, paid=True, paid_amount=Decimal(300))
        db.add(m)
        gmembers.append(m)
    db.flush()
    placed = now - timedelta(days=9, hours=2)
    go = build_order(main, pz, placed, "delivered", group_id=grp.id, tip_choice=20)
    acc = placed + timedelta(minutes=2)
    go.status, go.accepted_at, go.preparing_at, go.ready_at, go.picked_up_at, go.delivered_at = "delivered", acc, acc, acc + timedelta(minutes=24), acc + timedelta(minutes=28), acc + timedelta(minutes=48)
    go.payment_status, go.partner_id = "paid", active_partners[0].id
    history(go, [("placed", placed, "system"), ("accepted", acc, "restaurant"), ("delivered", go.delivered_at, "delivery")])
    pay(go, "delivered")
    grp.order_id = go.id
    for m in gmembers:
        db.add(GroupOrderItem(group_order_id=grp.id, member_id=m.id, food_item_id=rnd.choice(pz_items[:5]).id, quantity=1))
    open_grp = GroupOrder(code="DEMO42", organizer_id=customers[1].id, restaurant_id=bh.id, title="Office biryani lunch", per_person_budget=Decimal(350), deadline_at=now + timedelta(hours=3), status="ordering", payment_mode="organizer")
    db.add(open_grp)
    db.flush()
    om = [GroupOrderMember(group_order_id=open_grp.id, user_id=c.id, display_name=c.profile.full_name) for c in (customers[1], customers[2])]
    db.add_all(om)
    db.flush()
    bh_items = items_of[bh.id]
    db.add(GroupOrderItem(group_order_id=open_grp.id, member_id=om[0].id, food_item_id=bh_items[0].id, quantity=1, addon_ids=[]))
    db.add(GroupOrderItem(group_order_id=open_grp.id, member_id=om[1].id, food_item_id=bh_items[2].id, quantity=1, addon_ids=[]))

    # ------------------------------------------------------------------ live orders (so every portal has something to show)
    live_specs = [
        (customers[1], bh, "placed", 4), (customers[2], bh, "placed", 2), (customers[3], bh, "preparing", 14), (customers[4], bh, "ready", 27),
        (main, bh, "picked_up", 33), (customers[5], restaurants["palasia-pizza"], "placed", 3), (customers[6], restaurants["burger-lab"], "accepted", 6), (customers[7], restaurants["dragon-bowl"], "preparing", 12),
    ]
    for cust, r, st, mins_ago in live_specs:
        placed = now - timedelta(minutes=mins_ago)
        o = build_order(cust, r, placed, st, tip_choice=10)
        o.payment_method = "upi" if o.payment_method == "cod" else o.payment_method
        o.payment_status = "paid"
        o.eta_at = placed + timedelta(minutes=o.prep_time_min + 20)
        stamps = {"placed": [("placed", placed, "system")]}
        acc = placed + timedelta(minutes=2)
        o.status = st
        steps = [("placed", placed, "system")]
        if st != "placed":
            o.accepted_at = acc
            steps.append(("accepted", acc, "restaurant"))
        if st in ("preparing", "ready", "picked_up"):
            o.preparing_at = acc + timedelta(minutes=1)
            steps.append(("preparing", o.preparing_at, "restaurant"))
        if st in ("ready", "picked_up"):
            o.ready_at = acc + timedelta(minutes=min(mins_ago - 3, 16))
            steps.append(("ready", o.ready_at, "restaurant"))
        if st == "picked_up":
            o.picked_up_at = now - timedelta(minutes=5)
            o.partner_id = partners[0].id
            steps.append(("picked_up", o.picked_up_at, "delivery"))
            db.add(DeliveryAssignment(order_id=o.id, partner_id=partners[0].id, status="picked_up", pickup_distance_km=1.4, drop_distance_km=round(o.distance_km, 1), earning=q2(Decimal(25) + Decimal(7) * Decimal(str(1.4 + o.distance_km))), tip=o.tip, bonus=Decimal(15),
                                      offered_at=now - timedelta(minutes=14), accepted_at=now - timedelta(minutes=13), arrived_restaurant_at=now - timedelta(minutes=7), picked_up_at=o.picked_up_at))
        history(o, steps)
        pay(o, st)
    db.flush()
    p1 = partners[0]
    p1.current_lat, p1.current_lng = (bh.lat + PLACES["Vijay Nagar"].lat) / 2, (bh.lng + PLACES["Vijay Nagar"].lng) / 2

    # ------------------------------------------------------------------ refunds, tickets, payouts, notifications
    paid_delivered = [o for o in all_delivered if o.payment_method in ("upi", "card") and o.customer_id != main.id][:3]
    for o, reason in zip(paid_delivered, ["Item missing from the order", "Food arrived cold and spilled", "Wrong dish delivered"]):
        pay_row = db.scalar(select(Payment).where(Payment.order_id == o.id))
        db.add(Refund(order_id=o.id, payment_id=pay_row.id, user_id=o.customer_id, amount=q2(o.total * Decimal("0.4")), reason=reason, status="requested", created_at=now - timedelta(hours=rnd.randint(2, 30))))
        t = SupportTicket(ticket_no=f"KZ-T{rnd.randint(100000, 999999)}", user_id=o.customer_id, order_id=o.id, category="missing_item" if "missing" in reason else "wrong_item" if "Wrong" in reason else "order_issue", subject=reason, description=reason + ". Please help.", priority="high", created_at=now - timedelta(hours=rnd.randint(2, 30)))
        db.add(t)
        db.flush()
        db.add(SupportMessage(ticket_id=t.id, sender_id=o.customer_id, sender_role="customer", body=reason + ". Please help."))
    tickets = [
        (customers[8], "payment_issue", "Amount debited but order not placed", "open", "high"),
        (customers[9], "late_delivery", "Order arrived 40 minutes late", "in_progress", "high"),
        (customers[10], "other", "How do I change my registered phone number?", "resolved", "normal"),
        (customers[11], "refund_request", "Refund not received yet", "in_progress", "normal"),
        (owners[0], "menu_sync", "Unable to upload dish photos", "open", "normal"),
        (partners[3].user, "delivery_issue", "Customer address pin was wrong", "resolved", "normal"),
        (partners[1].user, "sos", "SOS from delivery partner", "closed", "urgent"),
    ]
    for u, cat, subj, st, pr in tickets:
        t = SupportTicket(ticket_no=f"KZ-T{rnd.randint(100000, 999999)}", user_id=u.id, category=cat, subject=subj, description=subj, status=st, priority=pr, created_at=now - timedelta(days=rnd.randint(0, 6), hours=rnd.randint(0, 20)), resolution="Sorted out with the customer." if st in ("resolved", "closed") else None,
                          resolved_at=now - timedelta(hours=5) if st in ("resolved", "closed") else None)
        db.add(t)
        db.flush()
        db.add(SupportMessage(ticket_id=t.id, sender_id=u.id, sender_role=u.role_name, body=subj))
        if st != "open":
            db.add(SupportMessage(ticket_id=t.id, sender_id=admin.id, sender_role="admin", body="Thanks for reaching out — we're looking into this right now."))
    for p, amt, st in ((partners[1], 850, "requested"), (partners[2], 1200, "requested"), (partners[3], 640, "paid")):
        db.add(PayoutRequest(partner_id=p.id, amount=Decimal(amt), destination=f"UPI · {p.upi_id}", status=st, processed_at=now - timedelta(days=2) if st == "paid" else None, created_at=now - timedelta(days=rnd.randint(0, 3))))

    def note(u, typ, title, body):
        db.add(Notification(user_id=u.id, type=typ, title=title, body=body, created_at=now - timedelta(hours=rnd.randint(1, 48))))

    note(main, "promotion", "Weekend feast is on 🎉", "Use WEEKEND15 for 15% off on orders above ₹249.")
    note(main, "promotion", "You earned FoodCoins", "Your last order added coins to your wallet.")
    note(main, "order_delivered", "Delivered. Enjoy your meal! 😋", "Rate your last order to earn FoodCoins.")
    note(admin, "support", "New ticket · Payment issue", "Amount debited but order not placed")
    note(owners[0], "new_order", "New order received", "Check the Orders board.")
    note(partners[0].user, "delivery_request", "Welcome back", "Go online to receive delivery requests.")

    # ------------------------------------------------------------------ favourites + challenges for the demo customer
    for r in (bh, restaurants["sarafa"], restaurants["dragon-bowl"]):
        db.add(Favorite(user_id=main.id, kind="restaurant", ref=str(r.id)))
    for it in (items_of[bh.id][0], items_of[restaurants["sarafa"].id][0], items_of[pz.id][1]):
        db.add(Favorite(user_id=main.id, kind="dish", ref=str(it.id)))
    db.add(Favorite(user_id=main.id, kind="cuisine", ref="North Indian"))
    engagement.ensure_challenges(db)
    db.flush()
    engagement.list_challenges(db, main.id)  # back-fills progress from history
    db.commit()
