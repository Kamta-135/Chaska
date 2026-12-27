import pytest

from tests.conftest import deliver_via_demo, fill_cart, login, place_order, pay_mock, restaurant_menu


@pytest.fixture(scope="module")
def menu(client):
    return restaurant_menu(client, "green-fork")


def test_new_user_gets_welcome_coins_and_first_order_reward(client, customer, menu):
    _, items = menu
    fc = customer.get("/me/foodcoins").json()
    assert fc["balance"] > 0 and fc["transactions"]["items"], "welcome bonus is ledgered"
    start = fc["balance"]
    o = place_order(customer, items[0], 3, "cod")["order"]
    assert o["pricing"]["subtotal"] > 0
    deliver_via_demo(customer, o["id"])
    fc2 = customer.get("/me/foodcoins").json()
    assert fc2["balance"] > start and fc2["lifetime_earned"] > fc["lifetime_earned"]
    assert any(t["kind"] in ("order", "earn", "order_reward") or "order" in (t["reason"] or "") for t in fc2["transactions"]["items"])
    # ledger is consistent: the running balance always equals the wallet
    assert fc2["transactions"]["items"][0]["balance_after"] == fc2["balance"]


def test_redeem_reward_creates_personal_coupon_and_debits(client, customer, admin, menu):
    broke = customer.post("/me/foodcoins/redeem", {"reward_id": "pct20"})
    assert broke.status_code in (400, 409), "cannot redeem without enough coins"
    assert admin.post(f"/admin/users/{customer.user['id']}/foodcoins", {"amount": 400, "reason": "Test top-up"}).status_code == 200
    fc = customer.get("/me/foodcoins").json()
    cheap = min(fc["rewards"], key=lambda r: r["cost"])
    r = customer.post("/me/foodcoins/redeem", {"reward_id": cheap["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["balance"] == fc["balance"] - cheap["cost"]
    code = r.json()["coupon"]["code"]
    assert code in [c["code"] for c in customer.get("/me/coupons").json()["items"]]
    # the personal coupon is unusable by anybody else
    other = login(client, "customer3@chaska.demo")
    _, items = restaurant_menu(client, "green-fork")
    fill_cart(other, items[0], 3)
    other.post("/cart/coupon", {"code": code})
    assert other.get("/cart").json()["quote"]["coupon_discount"] == 0
    other.delete("/cart")
    assert customer.post("/me/foodcoins/redeem", {"reward_id": "does-not-exist"}).status_code == 404


def test_coin_redemption_at_checkout_is_capped_and_debited(client, customer, menu):
    _, items = menu
    fill_cart(customer, items[0], 3)
    q = customer.put("/cart/meta", {"coins": 100000}).json()["quote"]
    fc = q["foodcoins"]
    assert fc["used"] <= fc["max_usable"] and fc["used"] <= fc["available"]
    assert fc["discount"] <= 0.2 * q["subtotal"] + 0.01, "at most 20% of the food bill"
    before = customer.get("/me/foodcoins").json()["balance"]
    o = customer.post("/orders", {"address_id": customer.address_id, "payment_method": "cod"}).json()["order"]
    assert o["pricing"]["foodcoins_used"] == fc["used"]
    after = customer.get("/me/foodcoins").json()["balance"]
    assert after == before - fc["used"]
    # cancelling gives the coins back
    assert customer.post(f"/orders/{o['id']}/cancel", {"reason": "Testing refund of coins"}).status_code == 200
    assert customer.get("/me/foodcoins").json()["balance"] == before


def test_passport_and_challenges(client, customer, menu):
    _, items = menu
    p0 = customer.get("/me/passport").json()
    assert p0["orders_completed"] == 0
    deliver_via_demo(customer, place_order(customer, items[0], 2, "cod")["order"]["id"])
    p1 = customer.get("/me/passport").json()
    assert p1["orders_completed"] == 1 and p1["total_spent"] > 0 and p1["cuisines"]
    ch = customer.get("/me/challenges").json()["items"]
    assert ch and all("progress" in c and "target" in c for c in ch)
    seeded = login(client, "customer@chaska.demo").get("/me/passport").json()
    assert seeded["orders_completed"] >= 10 and seeded["favorite_cuisine"]


def test_notifications_flow(client, customer, menu):
    _, items = menu
    o = place_order(customer, items[0], 2, "cod")["order"]
    n = customer.get("/me/notifications").json()
    rows = n["items"]
    assert rows and customer.get("/me/notifications/unread-count").json()["unread"] >= 1
    assert customer.post(f"/me/notifications/{rows[0]['id']}/read").status_code == 200
    assert customer.post("/me/notifications/read-all").status_code == 200
    assert customer.get("/me/notifications/unread-count").json()["unread"] == 0
    # another user never sees these
    assert login(client, "customer4@chaska.demo").get("/me/notifications").json()["items"] != rows


def test_support_ticket_conversation(client, customer, admin, menu):
    _, items = menu
    o = place_order(customer, items[0], 2, "cod")["order"]
    t = customer.post("/me/support/tickets", {"category": "late_delivery", "subject": "Order is very late", "description": "Waiting for 70 minutes", "order_id": o["id"]})
    assert t.status_code == 201, t.text
    tid = t.json()["ticket"]["id"]
    assert customer.post(f"/me/support/tickets/{tid}/messages", {"body": "Any update?"}).status_code == 201
    assert admin.post(f"/admin/support/tickets/{tid}/reply", {"body": "Sorry! Checking with the restaurant."}).status_code in (200, 201)
    detail = customer.get(f"/me/support/tickets/{tid}").json()["ticket"]
    assert len(detail["messages"]) >= 3
    assert login(client, "customer5@chaska.demo").get(f"/me/support/tickets/{tid}").status_code == 404


def test_refund_workflow_request_approve_complete(client, customer, admin, menu):
    _, items = menu
    placed = place_order(customer, items[0], 2, "upi")
    oid = placed["order"]["id"]
    pay_mock(customer, placed)
    deliver_via_demo(customer, oid)
    r = customer.post(f"/orders/{oid}/refund-request", {"reason": "Food was cold on arrival", "amount": 100})
    assert r.status_code == 201, r.text
    rid = r.json()["refund"]["id"]
    assert customer.post(f"/orders/{oid}/refund-request", {"reason": "Second request please", "amount": 50}).status_code == 409
    too_much = admin.post(f"/admin/refunds/{rid}/approve", {"amount": 99999})
    assert too_much.status_code in (400, 409)
    ok = admin.post(f"/admin/refunds/{rid}/approve", {"amount": 100, "destination": "source", "note": "Goodwill"})
    assert ok.status_code == 200, ok.text
    done = admin.post(f"/admin/refunds/{rid}/complete", {})
    assert done.status_code in (200, 409)
    rows = customer.get("/me/refunds").json()
    rows = rows.get("items", rows)
    mine = next(x for x in rows if x["id"] == rid)
    assert mine["status"] in ("completed", "processing", "approved")
