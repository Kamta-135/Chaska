import uuid

import pytest

from tests.conftest import LAT, LNG, Session, login, restaurant_menu


def _friend(client) -> Session:
    email = f"g{uuid.uuid4().hex[:10]}@example.com"
    phone = "8" + str(uuid.uuid4().int)[:9]
    d = client.post("/api/v1/auth/signup", json={"email": email, "password": "Str0ng!pass", "full_name": "Group Friend", "phone": phone}).json()
    s = Session(client, d["access_token"], d["user"])
    s.post("/me/addresses", {"label": "home", "line1": "5 Friend Road", "lat": LAT, "lng": LNG, "is_default": True})
    return s


@pytest.fixture()
def menu(client):
    return restaurant_menu(client, "palasia-pizza")


def test_group_order_full_flow_with_split_payments(client, customer, menu):
    rid, items = menu
    friend = _friend(client)
    g = customer.post("/group-orders", {"restaurant_id": rid, "title": "Friday pizza", "per_person_budget": 500})
    assert g.status_code in (200, 201), g.text
    code = g.json()["group"]["code"]

    # a stranger only sees a preview until they join
    preview = friend.get(f"/group-orders/{code}").json()
    assert "items" not in preview.get("group", preview) or preview["group"].get("is_member") is False
    assert friend.post(f"/group-orders/{code}/join").status_code == 200

    a = customer.post(f"/group-orders/{code}/items", {"food_item_id": items[0]["id"], "quantity": 1})
    b = friend.post(f"/group-orders/{code}/items", {"food_item_id": items[1]["id"], "quantity": 2})
    assert a.status_code in (200, 201) and b.status_code in (200, 201), (a.text, b.text)

    grp = customer.get(f"/group-orders/{code}").json()["group"]
    assert len(grp["members"]) == 2
    shares = {m["name"]: m for m in grp["members"]}
    assert all(float(m["share"]) > 0 for m in grp["members"]), grp["members"]
    total_shares = round(sum(float(m["share"]) for m in grp["members"]), 2)
    assert abs(total_shares - float(grp["totals"]["total"])) <= 0.05, "per-person amounts add up to the bill"

    # only the organiser can lock and check out
    assert friend.post(f"/group-orders/{code}/lock").status_code == 403
    assert customer.post(f"/group-orders/{code}/lock").status_code == 200
    late = friend.post(f"/group-orders/{code}/items", {"food_item_id": items[0]["id"], "quantity": 1})
    assert late.status_code in (400, 409), "no more additions once locked"

    co = customer.post(f"/group-orders/{code}/checkout", {"address_id": customer.address_id, "payment_mode": "individual", "payment_method": "upi", "contact_phone": "9827012345"})
    assert co.status_code in (200, 201), co.text
    order_id = co.json()["order"]["id"]
    assert co.json()["order"]["status"] == "pending_payment"

    # each person pays only their own share; order is placed once everyone has paid
    p1 = customer.post(f"/group-orders/{code}/pay-share", {"payment_method": "upi"})
    assert p1.status_code == 200, p1.text
    pay1 = p1.json()["payment"]["payment"]
    assert float(pay1["amount"]) == pytest.approx(float(shares["Test Customer"]["share"]), abs=0.05)
    assert customer.post("/payments/verify", {"payment_id": pay1["id"], "outcome": "success"}).status_code == 200
    assert customer.get(f"/orders/{order_id}").json()["order"]["status"] == "pending_payment"

    p2 = friend.post(f"/group-orders/{code}/pay-share", {"payment_method": "upi"})
    assert p2.status_code == 200, p2.text
    pay2 = p2.json()["payment"]["payment"]
    assert friend.post("/payments/verify", {"payment_id": pay2["id"], "outcome": "success"}).status_code == 200
    assert customer.get(f"/orders/{order_id}").json()["order"]["status"] == "placed"
    # the friend can see the order they contributed to
    assert friend.get(f"/group-orders/{code}").json()["group"]["status"] == "placed"


def test_group_order_organizer_pays_all(client, customer, menu):
    rid, items = menu
    friend = _friend(client)
    code = customer.post("/group-orders", {"restaurant_id": rid}).json()["group"]["code"]
    friend.post(f"/group-orders/{code}/join")
    customer.post(f"/group-orders/{code}/items", {"food_item_id": items[0]["id"], "quantity": 1})
    friend.post(f"/group-orders/{code}/items", {"food_item_id": items[1]["id"], "quantity": 1})
    co = customer.post(f"/group-orders/{code}/checkout", {"address_id": customer.address_id, "payment_mode": "organizer", "payment_method": "cod", "contact_phone": "9827012345"})
    assert co.status_code in (200, 201), co.text
    assert co.json()["order"]["status"] == "placed"
    assert len(co.json()["order"]["items"]) == 2


def test_group_order_rules(client, customer, menu):
    rid, items = menu
    code = customer.post("/group-orders", {"restaurant_id": rid}).json()["group"]["code"]
    empty = customer.post(f"/group-orders/{code}/checkout", {"address_id": customer.address_id, "payment_method": "cod", "contact_phone": "9827012345"})
    assert empty.status_code == 409 and empty.json()["error"]["code"] == "group_empty"
    assert customer.get("/group-orders/NOSUCH1").status_code == 404
    outsider = _friend(client)
    assert outsider.post(f"/group-orders/{code}/items", {"food_item_id": items[0]["id"], "quantity": 1}).status_code in (403, 404)
    mine = customer.get("/group-orders").json()
    assert code in str(mine)


def test_seeded_demo_group_is_visible(client):
    c = login(client, "customer@chaska.demo")
    g = c.get("/group-orders/DEMO42")
    assert g.status_code == 200 and g.json()["group"]["status"] == "ordering"
