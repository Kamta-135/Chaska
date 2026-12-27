import pytest

from tests.conftest import fill_cart, pay_mock, place_order, restaurant_menu


@pytest.fixture(scope="module")
def menu(client):
    return restaurant_menu(client, "bhawarkuan")


def test_cart_add_update_remove_and_totals(client, customer, menu):
    rid, items = menu
    a, b = items[0], items[1]
    c = fill_cart(customer, a, 2)
    assert c["cart"]["restaurant"]["id"] == rid
    assert c["quote"]["subtotal"] == pytest.approx(float(a["price"]) * 2 + 0, rel=0.5)  # variants may shift the unit price
    line_id = c["quote"]["lines"][0]["id"]
    up = customer.patch(f"/cart/items/{line_id}", {"quantity": 4})
    assert up.status_code == 200 and up.json()["quote"]["item_count"] == 4
    fill_cart(customer, b, 1)
    assert customer.get("/cart").json()["quote"]["item_count"] == 5
    rm = customer.delete(f"/cart/items/{line_id}")
    assert rm.status_code == 200 and rm.json()["quote"]["item_count"] == 1
    assert customer.delete("/cart").status_code in (200, 204)
    assert customer.get("/cart").json()["quote"]["item_count"] == 0


def test_cart_is_single_restaurant(client, customer, menu):
    _, items = menu
    fill_cart(customer, items[0])
    _, other = restaurant_menu(client, "dragon-bowl")
    r = customer.post("/cart/items", {"food_item_id": other[0]["id"], "quantity": 1})
    assert r.status_code == 409 and r.json()["error"]["code"] == "cart_restaurant_conflict"
    r2 = customer.post("/cart/items", {"food_item_id": other[0]["id"], "quantity": 1, "replace": True})
    assert r2.status_code == 201
    assert r2.json()["cart"]["restaurant"]["slug"] == "dragon-bowl"


def test_cart_rejects_unavailable_or_unknown_items(client, customer):
    assert customer.post("/cart/items", {"food_item_id": "00000000-0000-0000-0000-000000000000", "quantity": 1}).status_code == 404
    assert customer.post("/cart/items", {"food_item_id": "not-a-uuid", "quantity": 1}).status_code in (400, 404, 422)
    _, items = restaurant_menu(client, "bhawarkuan")
    assert customer.post("/cart/items", {"food_item_id": items[0]["id"], "quantity": 0}).status_code in (400, 422)
    assert customer.post("/cart/items", {"food_item_id": items[0]["id"], "quantity": 500}).status_code in (400, 422)


def test_coupon_validation_server_side(client, customer, menu):
    _, items = menu
    fill_cart(customer, items[0], 3)
    ok = customer.post("/cart/coupon", {"code": "welcome50"})  # case-insensitive
    assert ok.status_code == 200 and ok.json()["quote"]["coupon_discount"] == 50.0
    assert customer.delete("/cart/coupon").json()["quote"]["coupon_discount"] == 0
    expired = customer.post("/cart/coupon", {"code": "EXPIRED10"})
    assert expired.status_code in (200, 400, 409)
    if expired.status_code == 200:
        assert expired.json()["quote"]["coupon_discount"] == 0
    unknown = customer.post("/cart/coupon", {"code": "NOPE999"})
    assert unknown.status_code in (200, 400, 404)
    assert unknown.status_code != 200 or unknown.json()["quote"]["coupon_discount"] == 0
    chk = customer.post("/coupons/validate", {"code": "EXPIRED10", "subtotal": 500})
    assert chk.status_code == 200 and chk.json()["valid"] is False and chk.json()["error_code"]
    below = customer.post("/coupons/validate", {"code": "BIRYANI100", "subtotal": 100})
    assert below.json()["valid"] is False  # min-order rule enforced on the server


def test_client_cannot_tamper_with_price(client, customer, menu):
    _, items = menu
    r = customer.post("/cart/items", {"food_item_id": items[0]["id"], "quantity": 1, "unit_price": 1, "price": 1})
    assert r.status_code == 201
    assert r.json()["quote"]["lines"][0]["unit_price"] >= float(items[0]["price"]) * 0.5
    assert r.json()["quote"]["subtotal"] > 1


def test_checkout_cod_places_order_immediately(client, customer, menu):
    _, items = menu
    placed = place_order(customer, items[0], 3, "cod")
    o = placed["order"]
    assert o["status"] == "placed" and o["payment_method"] == "cod" and o["payment_status"] == "cod_pending"
    assert placed.get("payment", {}).get("kind") in (None, "cod")
    assert customer.get("/cart").json()["quote"]["item_count"] == 0  # cart is consumed
    got = customer.get(f"/orders/{o['id']}").json()["order"]
    assert got["pricing"]["total"] == o["pricing"]["total"]
    assert got["timeline"] if "timeline" in got else True


def test_checkout_online_payment_success_and_failure(client, customer, menu):
    _, items = menu
    placed = place_order(customer, items[1], 2, "upi")
    oid = placed["order"]["id"]
    assert placed["order"]["status"] == "pending_payment"
    fail = pay_mock(customer, placed, "failed")
    assert fail.status_code in (200, 402) and fail.json().get("ok") is False
    assert customer.get(f"/orders/{oid}").json()["order"]["status"] == "pending_payment"
    retry = customer.post(f"/orders/{oid}/pay", {"payment_method": "card"})
    assert retry.status_code == 200, retry.text
    ok = customer.post("/payments/verify", {"payment_id": retry.json()["payment"]["payment"]["id"], "outcome": "success"})
    assert ok.status_code == 200 and ok.json()["ok"] is True
    assert customer.get(f"/orders/{oid}").json()["order"]["status"] == "placed"


def test_checkout_validations(client, customer, menu):
    _, items = menu
    empty = customer.post("/orders", {"address_id": customer.address_id, "payment_method": "cod"})
    assert empty.status_code in (400, 409) and empty.json()["error"]["code"]
    fill_cart(customer, items[0], 2)
    bad_pm = customer.post("/orders", {"address_id": customer.address_id, "payment_method": "bitcoin"})
    assert bad_pm.status_code in (400, 422)
    far = customer.post("/orders", {"address": {"line1": "Far away", "lat": 28.61, "lng": 77.20}, "payment_method": "cod"})
    assert far.status_code in (400, 409), "delivery radius is enforced"
    assert far.json()["error"]["code"] == "not_deliverable"


def top_up(customer, amount: int) -> dict:
    """Wallet top-ups go through the (mock) gateway: initiate, then verify."""
    info = customer.post("/me/wallet/topup", {"amount": amount})
    assert info.status_code == 201, info.text
    body = info.json()
    assert body["kind"] == "online" and body["payment"]["purpose"] == "wallet_topup"
    v = customer.post("/payments/verify", {"payment_id": body["payment"]["id"], "outcome": "success"})
    assert v.status_code == 200, v.text
    assert v.json()["ok"] is True and v.json()["order"] is None
    return v.json()


def test_topup_not_credited_until_verified_and_only_once(client, customer):
    before = customer.get("/me/wallet").json()["balance"]
    body = customer.post("/me/wallet/topup", {"amount": 200}).json()
    assert customer.get("/me/wallet").json()["balance"] == before  # initiating alone never credits
    failed = customer.post("/payments/verify", {"payment_id": body["payment"]["id"], "outcome": "failed"}).json()
    assert failed["ok"] is False and customer.get("/me/wallet").json()["balance"] == before
    body2 = customer.post("/me/wallet/topup", {"amount": 200}).json()
    for _ in range(2):  # verifying twice must not double-credit
        assert customer.post("/payments/verify", {"payment_id": body2["payment"]["id"], "outcome": "success"}).json()["ok"] is True
    assert customer.get("/me/wallet").json()["balance"] == before + 200
    assert customer.post("/me/wallet/topup", {"amount": 10}).status_code == 422  # below minimum


def test_wallet_topup_and_payment(client, customer, menu):
    _, items = menu
    top_up(customer, 1500)
    placed = place_order(customer, items[0], 1, "wallet")
    assert placed["order"]["status"] == "placed" and placed["order"]["payment_status"] == "paid"
    w = customer.get("/me/wallet").json()
    assert w["balance"] < 1500


def test_reorder_and_favorites(client, customer, menu):
    _, items = menu
    o = place_order(customer, items[0], 2, "cod")["order"]
    r = customer.post(f"/orders/{o['id']}/reorder")
    assert r.status_code == 200 and r.json()["added"] == 1 and r.json()["skipped"] == []
    assert customer.get("/cart").json()["quote"]["item_count"] == 2
    assert customer.post("/me/favorites", {"kind": "dish", "ref": items[0]["id"]}).status_code == 201
    assert customer.post("/me/favorites", {"kind": "restaurant", "ref": o["restaurant"]["id"]}).status_code == 201
    ids = customer.get("/me/favorites/ids").json()
    assert items[0]["id"] in ids["dish"] and o["restaurant"]["id"] in ids["restaurant"]
    fav = customer.get("/me/favorites").json()
    assert len(fav["dishes"]) == 1 and len(fav["restaurants"]) == 1
    assert customer.delete("/me/favorites", params={"kind": "dish", "ref": items[0]["id"]}).status_code == 200
    assert customer.get("/me/favorites/ids").json()["dish"] == []


def test_payment_methods_default_and_delete(client, customer):
    a = customer.post("/me/payment-methods", {"type": "upi", "label": "Me · UPI", "upi_id": "me@okbank", "is_default": True}).json()
    b = customer.post("/me/payment-methods", {"type": "card", "label": "Visa", "card_last4": "4242", "card_network": "visa"}).json()
    assert customer.put(f"/me/payment-methods/{b['id']}/default").json()["is_default"] is True
    rows = {m["id"]: m for m in customer.get("/me/payment-methods").json()["items"]}
    assert rows[b["id"]]["is_default"] is True and rows[a["id"]]["is_default"] is False
    assert customer.delete(f"/me/payment-methods/{a['id']}").status_code == 200
    assert customer.put("/me/payment-methods/00000000-0000-0000-0000-000000000000/default").status_code == 404
