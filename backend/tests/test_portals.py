import uuid

import pytest

from tests.conftest import LAT, LNG, Session, fill_cart, login, place_order, restaurant_menu


def _new_item(name="Test Thali", price=180, **kw):
    return {"name": name, "description": "Made for tests", "price": price, "diet": "veg", "spice_level": 2, "cuisine": "North Indian", "prep_time_min": 15, **kw}


# ---------------------------------------------------------------------------------------------- restaurant portal
def test_menu_crud_variants_addons_and_public_visibility(client, owner):
    sec = owner.post("/restaurant-portal/menu/sections", {"name": f"Test Section {uuid.uuid4().hex[:4]}"})
    assert sec.status_code in (200, 201), sec.text
    sid = sec.json().get("id") or sec.json()["section"]["id"]
    ad = owner.post("/restaurant-portal/menu/addons", {"name": "Extra Raita", "price": 25, "is_veg": True})
    assert ad.status_code in (200, 201), ad.text
    add_id = ad.json().get("id") or ad.json()["addon"]["id"]
    body = _new_item(section_id=sid, variants=[{"name": "Regular", "price_delta": 0, "is_default": True}, {"name": "Large", "price_delta": 60}], addons=[{"addon_id": add_id}])
    r = owner.post("/restaurant-portal/menu/items", body)
    assert r.status_code in (200, 201), r.text
    item = r.json().get("item", r.json())
    iid = item["id"]

    # visible to customers straight away, with variants and add-ons
    pub = Session(client).get(f"/food/{iid}").json()
    pub = pub.get("item", pub)
    assert pub["name"] == "Test Thali" and len(pub["variants"]) == 2

    # edit price, then hide it – customers can no longer add it
    up = owner.put(f"/restaurant-portal/menu/items/{iid}", {**body, "price": 200})
    assert up.status_code == 200 and float(Session(client).get(f"/food/{iid}").json().get("item", {}).get("price", 200)) == 200
    assert owner.patch(f"/restaurant-portal/menu/items/{iid}/availability", {"is_available": False}).status_code == 200
    cust = Session(client)
    c = login(client, "customer@chaska.demo")
    c.delete("/cart")
    denied = c.post("/cart/items", {"food_item_id": iid, "quantity": 1})
    assert denied.status_code in (400, 409, 422), denied.text
    assert owner.delete(f"/restaurant-portal/menu/items/{iid}").status_code in (200, 204)


def test_menu_validation_and_isolation(client, owner):
    assert owner.post("/restaurant-portal/menu/items", _new_item(price=-5)).status_code == 422
    assert owner.post("/restaurant-portal/menu/items", _new_item(name="")).status_code == 422
    # a different restaurant's owner cannot touch this restaurant's dishes
    _, items = restaurant_menu(client, "bhawarkuan")
    other = login(client, "owner1@chaska.demo")
    assert other.put(f"/restaurant-portal/menu/items/{items[0]['id']}", _new_item()).status_code in (403, 404)
    assert other.delete(f"/restaurant-portal/menu/items/{items[0]['id']}").status_code in (403, 404)


def test_html_is_sanitised_in_dish_names(client, owner):
    r = owner.post("/restaurant-portal/menu/items", _new_item(name="<b>Bold</b> Chai <script>alert(1)</script>"))
    assert r.status_code == 201, r.text
    name = r.json()["item"]["name"]
    assert "<" not in name and ">" not in name
    owner.delete(f"/restaurant-portal/menu/items/{r.json()['item']['id']}")


def test_inventory_stock_blocks_overselling(client, owner):
    r = owner.post("/restaurant-portal/menu/items", _new_item(name="Limited Halwa", stock_qty=3))
    iid = r.json().get("item", r.json())["id"]
    c = login(client, "customer2@chaska.demo")
    c.delete("/cart")
    assert c.post("/cart/items", {"food_item_id": iid, "quantity": 2}).status_code == 201
    over = c.post("/cart/items", {"food_item_id": iid, "quantity": 5})
    assert over.status_code in (400, 409), "cannot add more than the stock"
    inv = owner.get("/restaurant-portal/inventory").json()
    rows = inv.get("items", inv)
    assert any(x["id"] == iid for x in rows)
    assert owner.put(f"/restaurant-portal/inventory/{iid}", {"stock_qty": 50}).status_code == 200
    assert c.post("/cart/items", {"food_item_id": iid, "quantity": 5}).status_code == 201
    c.delete("/cart")


def test_restaurant_coupon_and_offer_management(client, owner):
    code = "T" + uuid.uuid4().hex[:6].upper()
    r = owner.post("/restaurant-portal/coupons", {"code": code, "title": "Test coupon", "kind": "flat", "value": 40, "min_order": 200})
    assert r.status_code in (200, 201), r.text
    dup = owner.post("/restaurant-portal/coupons", {"code": code, "title": "Dup", "kind": "flat", "value": 10})
    assert dup.status_code == 409
    bad = owner.post("/restaurant-portal/coupons", {"code": "X" + code, "title": "Bad", "kind": "percent", "value": 250})
    assert bad.status_code in (400, 422)
    # scoped to this restaurant
    _, mine = restaurant_menu(client, "bhawarkuan")
    _, theirs = restaurant_menu(client, "dragon-bowl")
    cust = login(client, "customer6@chaska.demo")
    fill_cart(cust, theirs[0], 3)
    wrong = cust.post("/cart/coupon", {"code": code})
    assert wrong.status_code == 400 and wrong.json()["error"]["code"] == "restaurant_mismatch"
    cust.delete("/cart")
    fill_cart(cust, mine[0], 3)
    assert cust.post("/cart/coupon", {"code": code}).json()["quote"]["coupon_discount"] == 40
    cust.delete("/cart")
    o = owner.post("/restaurant-portal/offers", {"title": "Lunch 10% off", "kind": "percent", "value": 10, "min_order": 300, "max_discount": 80})
    assert o.status_code in (200, 201), o.text
    assert owner.get("/restaurant-portal/offers").status_code == 200


def test_review_response_and_reporting(client, owner, admin):
    revs = owner.get("/restaurant-portal/reviews").json()
    rows = revs.get("items", revs)
    assert rows
    rid = rows[0]["id"]
    resp = owner.post(f"/restaurant-portal/reviews/{rid}/respond", {"response": "Thank you for the feedback — see you again!"})
    assert resp.status_code == 200, resp.text
    pub = Session(client).get(f"/restaurants/bhawarkuan/reviews").json()
    assert any(r.get("response") for r in pub.get("items", pub))
    assert owner.post(f"/restaurant-portal/reviews/{rid}/report", {"reason": "Contains abusive language"}).status_code in (200, 201)


def test_owner_analytics_customers_and_privacy(client, owner):
    a = owner.get("/restaurant-portal/analytics").json()
    assert a["kpis"]["orders"] > 0 and a["kpis"]["revenue"] > 0 and a["top_dishes"] and a["revenue_by_day"] and a["peak_hours"]
    cust = owner.get("/restaurant-portal/customers").json()
    rows = cust.get("items", cust)
    assert rows
    blob = str(rows)
    assert "@chaska.demo" not in blob and "9827010" not in blob, "restaurants never see customer contact details"


def test_staff_roles_kitchen_cannot_edit_menu_or_staff(client):
    kitchen = login(client, "kitchen@chaska.demo")
    assert kitchen.get("/restaurant-portal/orders").status_code == 200
    assert kitchen.post("/restaurant-portal/menu/items", _new_item()).status_code == 403
    assert kitchen.get("/restaurant-portal/staff").status_code == 403
    assert kitchen.put("/restaurant-portal/profile", {"name": "Hacked"}).status_code == 403


def test_pause_restaurant_blocks_new_orders(client, owner):
    _, items = restaurant_menu(client, "bhawarkuan")
    c = login(client, "customer7@chaska.demo")
    owner.post("/restaurant-portal/availability", {"is_paused": False})
    fill_cart(c, items[0], 3)
    addr = c.get("/me/addresses").json()
    addr = (addr["items"] if isinstance(addr, dict) else addr)[0]["id"]
    assert owner.post("/restaurant-portal/availability", {"is_paused": True, "reason": "Power cut"}).status_code == 200
    try:
        r = c.post("/orders", {"address_id": addr, "payment_method": "cod"})
        assert r.status_code == 409 and r.json()["error"]["code"] == "restaurant_closed"
        blocked = c.post("/cart/items", {"food_item_id": items[1]["id"], "quantity": 1})
        assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "restaurant_closed"
        assert Session(client).get("/restaurants/bhawarkuan").json()["restaurant"]["is_open"] is False
    finally:
        owner.post("/restaurant-portal/availability", {"is_paused": False})
        c.delete("/cart")


# ---------------------------------------------------------------------------------------------- admin
def test_admin_dashboard_and_lists(client, admin):
    d = admin.get("/admin/dashboard").json()
    assert d["kpis"] and d["recent_orders"] and d["attention"] is not None
    for path in ("/admin/users", "/admin/restaurants", "/admin/partners", "/admin/orders", "/admin/payments", "/admin/refunds", "/admin/coupons", "/admin/offers", "/admin/reviews", "/admin/support/tickets", "/admin/foodcoins", "/admin/settings", "/admin/audit", "/admin/analytics", "/admin/payouts", "/admin/disputes", "/admin/challenges"):
        r = admin.get(path)
        assert r.status_code == 200, (path, r.text[:200])


def test_admin_restaurant_approval_workflow(client, admin):
    rows = admin.get("/admin/restaurants", params={"status": "pending"}).json()
    rows = rows.get("items", rows)
    assert rows, "seed contains pending restaurants"
    rid = rows[0]["id"]
    assert rid not in [x["id"] for x in Session(client).get("/restaurants", params={"page_size": 100}).json()["items"]]
    no_note = admin.post(f"/admin/restaurants/{rid}/status", {"status": "rejected"})
    assert no_note.status_code in (400, 422), "rejection needs a reason"
    ok = admin.post(f"/admin/restaurants/{rid}/status", {"status": "approved", "note": "Documents verified"})
    assert ok.status_code == 200, ok.text
    assert rid in [x["id"] for x in Session(client).get("/restaurants", params={"page_size": 100}).json()["items"]]
    sus = admin.post(f"/admin/restaurants/{rid}/status", {"status": "suspended", "note": "Test suspension"})
    assert sus.status_code == 200
    assert rid not in [x["id"] for x in Session(client).get("/restaurants", params={"page_size": 100}).json()["items"]]
    audit = admin.get("/admin/audit").json()
    assert "restaurant" in str(audit)


def test_admin_partner_approval_needs_verified_documents(client, admin):
    rows = admin.get("/admin/partners", params={"status": "pending"}).json()
    rows = rows.get("items", rows)
    assert rows
    pid = rows[0]["id"]
    r = admin.post(f"/admin/partners/{pid}/status", {"status": "approved"})
    assert r.status_code in (400, 409, 422), "cannot approve before licence/ID verification"
    ok = admin.post(f"/admin/partners/{pid}/status", {"status": "approved", "licence_verified": True, "id_verified": True})
    assert ok.status_code == 200, ok.text


def test_admin_coupon_lifecycle(client, admin):
    code = "A" + uuid.uuid4().hex[:6].upper()
    r = admin.post("/admin/coupons", {"code": code, "title": "Admin coupon", "kind": "percent", "value": 15, "max_discount": 100, "min_order": 250, "usage_limit": 2, "per_user_limit": 1})
    assert r.status_code in (200, 201), r.text
    cid = r.json().get("id") or r.json()["coupon"]["id"]
    _, items = restaurant_menu(client, "green-fork")
    c = login(client, "customer8@chaska.demo")
    fill_cart(c, items[0], 3)
    q = c.post("/cart/coupon", {"code": code}).json()["quote"]
    assert q["coupon_discount"] > 0 and q["coupon_discount"] <= 100
    assert admin.patch(f"/admin/coupons/{cid}/active", {"is_active": False}).status_code == 200
    q2 = c.post("/cart/coupon", {"code": code})
    assert q2.status_code != 200 or q2.json()["quote"]["coupon_discount"] == 0
    c.delete("/cart")


def test_admin_review_moderation_hides_review(client, admin):
    rows = admin.get("/admin/reviews").json()
    rows = rows.get("items", rows)
    rv = rows[0]
    r = admin.post(f"/admin/reviews/{rv['id']}/moderate", {"status": "hidden", "note": "Spam"})
    assert r.status_code == 200, r.text
    slug = rv["restaurant"]["slug"] if isinstance(rv.get("restaurant"), dict) else "bhawarkuan"
    pub = Session(client).get(f"/restaurants/{slug}/reviews", params={"page_size": 100}).json()
    assert rv["id"] not in [x["id"] for x in pub.get("items", pub)]


def test_admin_user_suspension_locks_login(client, admin):
    email = f"s{uuid.uuid4().hex[:8]}@example.com"
    d = client.post("/api/v1/auth/signup", json={"email": email, "password": "Str0ng!pass", "full_name": "To Suspend"}).json()
    uid = d["user"]["id"]
    assert admin.post(f"/admin/users/{uid}/status", {"is_active": False, "reason": "Fraud check"}).status_code == 200
    assert client.post("/api/v1/auth/login", json={"email": email, "password": "Str0ng!pass"}).status_code in (401, 403)
    tok = {"Authorization": "Bearer " + d["access_token"]}
    assert client.get("/api/v1/me/profile", headers=tok).status_code in (401, 403)
    assert admin.post(f"/admin/users/{uid}/status", {"is_active": True}).status_code == 200
    assert client.post("/api/v1/auth/login", json={"email": email, "password": "Str0ng!pass"}).status_code == 200


def test_admin_settings_change_takes_effect(client, admin):
    s = admin.get("/admin/settings").json()
    groups = s.get("settings", s)
    fees = groups["fees"]
    original = dict(fees)
    new = {**fees, "platform_fee": 9}
    assert admin.put("/admin/settings/fees", new).status_code == 200
    try:
        _, items = restaurant_menu(client, "green-fork")
        c = login(client, "customer9@chaska.demo")
        q = fill_cart(c, items[0], 1)["quote"]
        assert q["platform_fee"] == 9
    finally:
        admin.put("/admin/settings/fees", original)
        login(client, "customer9@chaska.demo").delete("/cart")


def test_admin_can_force_status_and_refund_cancelled_online_order(client, admin, customer):
    _, items = restaurant_menu(client, "green-fork")
    from tests.conftest import pay_mock

    placed = place_order(customer, items[0], 2, "upi")
    pay_mock(customer, placed)
    oid = placed["order"]["id"]
    r = admin.post(f"/admin/orders/{oid}/status", {"status": "cancelled", "note": "Restaurant unreachable"})
    assert r.status_code == 200, r.text
    assert customer.get(f"/orders/{oid}").json()["order"]["status"] == "cancelled"
    rf = customer.get("/me/refunds").json()
    assert any(x["order_id"] == oid for x in rf.get("items", rf))


# ---------------------------------------------------------------------------------------------- platform settings wiring
def test_maintenance_mode_pauses_checkout_only(client, admin, customer):
    """Maintenance (Admin → Settings → Platform) must actually stop new orders, be visible to clients and be reversible."""
    _, items = restaurant_menu(client, "green-fork")
    fill_cart(customer, items[0], 2)
    assert Session(client).get("/meta/config").json()["platform"]["maintenance"] is False
    assert admin.put("/admin/settings/platform", {"maintenance": True}).status_code == 200
    try:
        from app.routers import public

        public.clear_caches()
        cfg = Session(client).get("/meta/config").json()
        assert cfg["platform"]["maintenance"] is True and cfg["platform"]["support_email"]
        r = customer.post("/orders", {"address_id": customer.address_id, "payment_method": "cod"})
        assert r.status_code == 503 and r.json()["error"]["code"] == "maintenance", r.text
        # browsing and the cart keep working while orders are paused
        assert customer.get("/cart").status_code == 200
        assert Session(client).get("/restaurants").status_code == 200
    finally:
        assert admin.put("/admin/settings/platform", {"maintenance": False}).status_code == 200
    from app.routers import public

    public.clear_caches()
    assert customer.post("/orders", {"address_id": customer.address_id, "payment_method": "cod"}).status_code == 201


def test_new_restaurants_get_the_configured_default_commission(client, admin):
    original = admin.get("/admin/settings").json()
    groups = original.get("settings", original)
    old = dict(groups["commission"])
    assert admin.put("/admin/settings/commission", {"default_pct": 12.5}).status_code == 200
    try:
        email = f"c{uuid.uuid4().hex[:8]}@example.com"
        r = client.post("/api/v1/auth/signup", json={"email": email, "password": "Str0ng!pass", "full_name": "Comm Owner", "role": "restaurant", "restaurant": {"name": f"Comm Test {uuid.uuid4().hex[:4]}", "address_line": "9 MG Road", "area": "Vijay Nagar", "cuisines": ["Snacks"], "lat": 22.75, "lng": 75.89}})
        assert r.status_code == 201, r.text
        rid = Session(client, r.json()["access_token"]).get("/restaurant-portal/me").json()["restaurant"]["id"]
        rows = admin.get("/admin/restaurants", params={"status": "pending", "page_size": 100}).json()
        row = next(x for x in rows["items"] if x["id"] == rid)
        assert float(row["commission_pct"]) == 12.5
    finally:
        admin.put("/admin/settings/commission", old)


def test_fractional_settings_are_kept_and_bad_values_rejected(client, admin):
    groups = admin.get("/admin/settings").json()
    groups = groups.get("settings", groups)
    old_tax = dict(groups["tax"])
    try:
        r = admin.put("/admin/settings/tax", {"food_gst_pct": 2.5})
        assert r.status_code == 200, r.text
        tax = admin.get("/admin/settings").json()
        tax = tax.get("settings", tax)["tax"]
        assert tax["food_gst_pct"] == 2.5 and tax["service_gst_pct"] == old_tax["service_gst_pct"]
        assert admin.put("/admin/settings/tax", {"food_gst_pct": -1}).status_code in (400, 422)
        assert admin.put("/admin/settings/tax", {"food_gst_pct": "lots"}).status_code in (400, 422)
        assert admin.put("/admin/settings/tax", {"not_a_setting": 5}).status_code in (400, 422)
        # unknown groups and non-admins are refused
        assert admin.put("/admin/settings/nonsense", {"a": 1}).status_code == 422
        assert login(client, "customer@chaska.demo").put("/admin/settings/tax", {"food_gst_pct": 0}).status_code == 403
    finally:
        admin.put("/admin/settings/tax", old_tax)


# ---------------------------------------------------------------------------------------------- support-ticket order references
def test_tickets_can_only_reference_orders_the_user_is_part_of(client, admin, customer, owner):
    _, items = restaurant_menu(client, "green-fork")
    mine = place_order(customer, items[0], 2)["order"]["id"]
    other = login(client, "customer5@chaska.demo")
    body = {"category": "order_issue", "subject": "Something is off", "description": "Please check"}
    # own order: fine
    assert customer.post("/me/support/tickets", {**body, "order_id": mine}).status_code == 201
    # someone else's order: indistinguishable from a missing one
    theirs = other.get("/orders", params={"page_size": 1}).json()
    theirs = (theirs.get("items") or [None])[0]
    if theirs:
        r = customer.post("/me/support/tickets", {**body, "order_id": theirs["id"]})
        assert r.status_code == 404 and r.json()["error"]["code"] == "order_not_found"
    assert customer.post("/me/support/tickets", {**body, "order_id": str(uuid.uuid4())}).status_code == 404
    # a restaurant's staff may reference orders of their own kitchen; an unrelated rider may not
    rest_orders = owner.get("/restaurant-portal/orders", params={"page_size": 5}).json()
    rest_orders = rest_orders.get("items", rest_orders.get("orders", []))
    if rest_orders:
        assert owner.post("/me/support/tickets", {**body, "order_id": rest_orders[0]["id"]}).status_code == 201
    assert login(client, "delivery5@chaska.demo").post("/me/support/tickets", {**body, "order_id": mine}).status_code == 404
    # admins can reference any order
    assert admin.post("/me/support/tickets", {**body, "order_id": mine}).status_code == 201


def test_admin_list_filters_accept_exactly_what_the_console_sends(admin):
    """The admin UI sends explicit 'all' values for its 'no filter' chips – every list must accept them."""
    combos = [
        ("/admin/users", {"role": "all", "status": "all", "page": 1, "page_size": 20}),
        ("/admin/users", {"role": "customer", "status": "disabled", "q": "a"}),
        ("/admin/orders", {"status": "all", "page": 1, "page_size": 20}),
        ("/admin/restaurants", {"status": "all", "page": 1, "page_size": 20}),
        ("/admin/partners", {"status": "all", "page": 1, "page_size": 20}),
        ("/admin/payments", {"status": "all", "method": "upi", "page": 1, "page_size": 20}),
        ("/admin/refunds", {"status": "all", "page": 1, "page_size": 20}),
        ("/admin/payouts", {"status": "all", "page": 1, "page_size": 20}),
        ("/admin/reviews", {"status": "all", "rating": 5, "page": 1, "page_size": 20}),
        ("/admin/support/tickets", {"status": "all", "priority": "high", "page": 1, "page_size": 20}),
        ("/admin/support/tickets", {"status": "active"}),
    ]
    for path, params in combos:
        r = admin.get(path, params=params)
        assert r.status_code == 200, (path, params, r.text[:200])
