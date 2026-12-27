import pytest

from tests.conftest import find_offered_rider, login, pay_mock, place_order, restaurant_menu


@pytest.fixture(scope="module")
def menu(client):
    return restaurant_menu(client, "bhawarkuan")


def _status(customer, oid):
    return customer.get(f"/orders/{oid}").json()["order"]["status"]


def test_full_happy_path_customer_restaurant_delivery(client, quiet_dispatch, customer, owner, menu):
    """placed → accepted → preparing → ready → (partner accepts) → picked_up → delivered with OTP, FoodCoins credited."""
    _, items = menu
    coins_before = customer.get("/me/foodcoins").json()["balance"]
    placed = place_order(customer, items[0], 3, "upi")
    oid = placed["order"]["id"]
    assert _status(customer, oid) == "pending_payment"
    assert pay_mock(customer, placed).json()["ok"] is True
    assert _status(customer, oid) == "placed"

    # restaurant sees it in the orders board and accepts with a prep time
    board = owner.get("/restaurant-portal/orders").json()["items"]
    assert oid in [o["id"] for o in board]
    acc = owner.post(f"/restaurant-portal/orders/{oid}/accept", {"prep_time_min": 20})
    assert acc.status_code == 200 and acc.json()["order"]["status"] == "accepted"
    assert owner.post(f"/restaurant-portal/orders/{oid}/status", {"status": "preparing"}).status_code == 200
    assert owner.post(f"/restaurant-portal/orders/{oid}/status", {"status": "ready"}).status_code == 200
    assert _status(customer, oid) == "ready"

    # delivery assignment: the nearest free partner is offered the order and accepts it
    rider, req = find_offered_rider(client, oid)
    assert req["earning"] > 0 and req["pickup_distance_km"] >= 0
    acc = rider.post(f"/delivery/requests/{req['id']}/accept")
    assert acc.status_code == 200, acc.text
    active = rider.get("/delivery/active").json()["assignment"]
    assert active["order_id"] == oid
    aid = active["id"]

    assert rider.post(f"/delivery/deliveries/{aid}/step", {"step": "arrived_restaurant"}).status_code == 200
    assert rider.post(f"/delivery/deliveries/{aid}/step", {"step": "picked_up"}).status_code == 200
    assert _status(customer, oid) == "picked_up"
    tracking = customer.get(f"/orders/{oid}/tracking").json()
    assert tracking["status"] == "picked_up" and tracking["route"]
    assert rider.post(f"/delivery/deliveries/{aid}/step", {"step": "arrived_customer"}).status_code == 200

    # wrong OTP is rejected, correct one completes the order
    otp = customer.get(f"/orders/{oid}").json()["order"]["delivery_otp"]
    assert otp and len(otp) == 4
    wrong = "0000" if otp != "0000" else "1111"
    bad = rider.post(f"/delivery/deliveries/{aid}/step", {"step": "delivered", "otp": wrong})
    assert bad.status_code == 400 and bad.json()["error"]["code"] == "invalid_otp"
    assert _status(customer, oid) != "delivered"
    done = rider.post(f"/delivery/deliveries/{aid}/step", {"step": "delivered", "otp": otp})
    assert done.status_code == 200, done.text
    assert _status(customer, oid) == "delivered"

    # FoodCoins earned on delivery + rider earnings recorded
    coins_after = customer.get("/me/foodcoins").json()
    assert coins_after["balance"] > coins_before
    hist = rider.get("/delivery/history").json()
    assert any(h["order_id"] == oid for h in hist["items"])
    assert rider.get("/delivery/earnings", params={"range": "today"}).json()["summary"]["total"] > 0

    # review after delivery – once only
    rev = customer.post(f"/orders/{oid}/review", {"food": 5, "packaging": 4, "restaurant": 5, "delivery": 5, "overall": 5, "comment": "Superb dum, still hot."})
    assert rev.status_code in (200, 201), rev.text
    again = customer.post(f"/orders/{oid}/review", {"food": 5, "packaging": 4, "restaurant": 5, "overall": 5})
    assert again.status_code == 409


def test_restaurant_can_reject_and_customer_is_refunded(client, customer, owner, menu):
    _, items = menu
    placed = place_order(customer, items[0], 2, "upi")
    oid = placed["order"]["id"]
    pay_mock(customer, placed)
    rej = owner.post(f"/restaurant-portal/orders/{oid}/reject", {"reason": "Out of stock today"})
    assert rej.status_code == 200
    o = customer.get(f"/orders/{oid}").json()["order"]
    assert o["status"] == "rejected"
    refunds = customer.get("/me/refunds").json()
    rows = refunds.get("items", refunds)
    assert any(r["order_id"] == oid for r in rows), "captured online payment is refunded automatically"


def test_delay_updates_eta_with_reason(client, customer, owner, menu):
    _, items = menu
    oid = place_order(customer, items[0], 2, "cod")["order"]["id"]
    owner.post(f"/restaurant-portal/orders/{oid}/accept", {"prep_time_min": 15})
    before = customer.get(f"/orders/{oid}/tracking").json()
    r = owner.post(f"/restaurant-portal/orders/{oid}/delay", {"minutes": 10, "reason": "Kitchen is busy"})
    assert r.status_code == 200, r.text
    after = customer.get(f"/orders/{oid}/tracking").json()
    assert after["eta_min"] >= before["eta_min"] + 5
    assert "busy" in (after["eta_reason"] or "").lower() and after["eta_log"]


def test_restaurant_cannot_touch_other_restaurants_orders(client, customer, menu):
    _, other = restaurant_menu(client, "dragon-bowl")
    oid = place_order(customer, other[0], 2, "cod")["order"]["id"]
    owner = login(client, "restaurant@chaska.demo")  # Bhawarkuan
    assert owner.post(f"/restaurant-portal/orders/{oid}/accept", {}).status_code == 404
    assert owner.get(f"/restaurant-portal/orders/{oid}").status_code == 404


def test_illegal_transitions_are_blocked(client, customer, owner, menu):
    _, items = menu
    oid = place_order(customer, items[0], 2, "cod")["order"]["id"]
    # cannot skip acceptance
    r = owner.post(f"/restaurant-portal/orders/{oid}/status", {"status": "ready"})
    assert r.status_code in (400, 409)
    assert _status(customer, oid) == "placed"
    # customers cannot advance orders through the restaurant API
    assert customer.post(f"/restaurant-portal/orders/{oid}/accept", {}).status_code == 403


def test_customer_cancel_rules(client, customer, owner, menu):
    _, items = menu
    oid = place_order(customer, items[0], 2, "cod")["order"]["id"]
    ok = customer.post(f"/orders/{oid}/cancel", {"reason": "Ordered by mistake"})
    assert ok.status_code == 200 and _status(customer, oid) == "cancelled"
    # after the kitchen starts preparing, the customer can no longer cancel
    oid2 = place_order(customer, items[0], 2, "cod")["order"]["id"]
    owner.post(f"/restaurant-portal/orders/{oid2}/accept", {})
    owner.post(f"/restaurant-portal/orders/{oid2}/status", {"status": "preparing"})
    late = customer.post(f"/orders/{oid2}/cancel", {"reason": "Changed my mind"})
    assert late.status_code in (400, 409)
    assert _status(customer, oid2) == "preparing"


def test_customers_cannot_read_each_others_orders(client, customer, menu):
    _, items = menu
    oid = place_order(customer, items[0], 1, "cod")["order"]["id"]
    other = login(client, "customer2@chaska.demo")
    assert other.get(f"/orders/{oid}").status_code == 404
    assert other.post(f"/orders/{oid}/cancel", {}).status_code == 404


def test_delivery_partner_can_reject_and_order_is_reoffered(client, quiet_dispatch, customer, owner, menu):
    _, items = menu
    placed = place_order(customer, items[0], 3, "upi")
    oid = placed["order"]["id"]
    pay_mock(customer, placed)
    owner.post(f"/restaurant-portal/orders/{oid}/accept", {})
    rider, req = find_offered_rider(client, oid)
    assert rider.post(f"/delivery/requests/{req['id']}/reject", {"reason": "Too far"}).status_code == 200
    assert oid not in [r["order_id"] for r in rider.get("/delivery/requests").json()["items"]]
    assert _status(customer, oid) in ("accepted", "preparing", "ready")


def test_admin_manual_assignment(client, quiet_dispatch, customer, owner, admin, menu):
    _, items = menu
    oid = place_order(customer, items[0], 3, "cod")["order"]["id"]
    owner.post(f"/restaurant-portal/orders/{oid}/accept", {})
    plist = admin.get("/admin/partners", params={"status": "approved"}).json()
    rows = plist.get("items", plist)
    free = next(p for p in rows if not p.get("busy") and p["email"] != "delivery@chaska.demo")
    r = admin.post(f"/admin/orders/{oid}/assign", {"partner_id": free["id"]})
    assert r.status_code == 200, r.text
    rider = login(client, free["email"])
    offers = rider.get("/delivery/requests").json()["items"]
    mine = next(x for x in offers if x["order_id"] == oid)
    assert rider.post(f"/delivery/requests/{mine['id']}/accept").status_code == 200
    assert rider.get("/delivery/active").json()["assignment"]["order_id"] == oid
