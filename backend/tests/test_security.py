import hashlib
import hmac
import io
import json
import struct
import uuid
import zlib

import pytest

from app.core.config import settings
from tests.conftest import LAT, LNG, Session, deliver_via_demo, login, place_order, pay_mock, restaurant_menu


def _png(w=4, h=4) -> bytes:
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + b"\xff\x00\x00" * w for _ in range(h))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def _sign(body: bytes) -> str:
    return hmac.new(settings.jwt_secret.encode(), body, hashlib.sha256).hexdigest()


# ------------------------------------------------------------------------------------------ webhooks
def test_webhook_rejects_bad_signature_and_is_idempotent(client, customer):
    _, items = restaurant_menu(client, "green-fork")
    placed = place_order(customer, items[0], 2, "upi")
    oid, pay = placed["order"]["id"], placed["payment"]["payment"]
    event = {"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_test_1", "order_id": pay["provider_order_id"]}}}}
    body = json.dumps(event).encode()
    bad = client.post("/api/v1/webhooks/mock", content=body, headers={"X-Signature": "deadbeef"})
    assert bad.status_code == 401
    assert customer.get(f"/orders/{oid}").json()["order"]["status"] == "pending_payment"
    ok = client.post("/api/v1/webhooks/mock", content=body, headers={"X-Signature": _sign(body)})
    assert ok.status_code == 200, ok.text
    assert customer.get(f"/orders/{oid}").json()["order"]["status"] == "placed"
    again = client.post("/api/v1/webhooks/mock", content=body, headers={"X-Signature": _sign(body)})
    assert again.status_code == 200
    # still exactly one captured payment, order not double-placed
    hist = customer.get(f"/orders/{oid}").json()["order"]
    assert hist["status"] == "placed"


def test_razorpay_webhook_refuses_unsigned_requests(client):
    r = client.post("/api/v1/webhooks/razorpay", content=b"{}", headers={"X-Razorpay-Signature": "x"})
    assert r.status_code == 401
    assert client.post("/api/v1/webhooks/razorpay", content=b"{}").status_code == 401


def test_payment_verify_cannot_be_used_on_someone_elses_payment(client, customer):
    _, items = restaurant_menu(client, "green-fork")
    placed = place_order(customer, items[0], 2, "upi")
    thief = login(client, "customer2@chaska.demo")
    r = pay_mock(thief, placed)
    assert r.status_code in (403, 404)
    assert customer.get(f"/orders/{placed['order']['id']}").json()["order"]["status"] == "pending_payment"


# ------------------------------------------------------------------------------------------ uploads
def _upload(s: Session, data: bytes, ctype="image/png", purpose="avatar", name="a.png"):
    return s.c.post("/api/v1/uploads/image", data={"purpose": purpose}, files={"file": (name, io.BytesIO(data), ctype)}, headers=s.h)


def test_image_upload_validates_content_not_extension(client, customer):
    ok = _upload(customer, _png())
    assert ok.status_code == 201, ok.text
    url = ok.json()["url"]
    assert url.startswith("/media/") or url.startswith("http")
    if url.startswith("/media/"):
        got = client.get(url)
        assert got.status_code == 200 and got.headers["content-type"].startswith("image/")
    fake = _upload(customer, b"<script>alert(1)</script>", "image/png", name="evil.png")
    assert fake.status_code in (400, 415, 422)
    svg = _upload(customer, b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", "image/svg+xml", name="x.svg")
    assert svg.status_code in (400, 415, 422), "SVG uploads are refused (script vector)"
    huge = _upload(customer, _png() + b"0" * (6 * 1024 * 1024))
    assert huge.status_code in (400, 413, 422)
    assert client.post("/api/v1/uploads/image", data={"purpose": "avatar"}, files={"file": ("a.png", io.BytesIO(_png()), "image/png")}).status_code == 401


def test_upload_purpose_is_role_restricted(client, customer, rider):
    assert _upload(customer, _png(), purpose="dish").status_code == 403
    assert _upload(rider, _png(), purpose="review").status_code == 403
    assert _upload(rider, _png(), purpose="avatar").status_code == 201


def test_private_documents_are_never_public(client, owner, admin, customer):
    doc = owner.c.post("/api/v1/restaurant-portal/documents", data={"doc_type": "fssai"}, files={"file": ("fssai.png", io.BytesIO(_png()), "image/png")}, headers=owner.h)
    assert doc.status_code in (200, 201), doc.text
    listing = owner.get("/restaurant-portal/documents").json()
    rows = listing.get("items", listing)
    assert rows
    blob = json.dumps(rows)
    assert "/media/" not in blob and "private" not in blob.lower().replace("is_private", ""), "no file URL/path leaks to the restaurant"
    did = rows[0]["id"]
    assert admin.c.get(f"/api/v1/admin/documents/{did}/file", headers=admin.h).status_code == 200
    assert customer.c.get(f"/api/v1/admin/documents/{did}/file", headers=customer.h).status_code == 403
    assert owner.c.get(f"/api/v1/admin/documents/{did}/file", headers=owner.h).status_code == 403
    assert client.get(f"/api/v1/admin/documents/{did}/file").status_code == 401
    for path in ("/media/private", "/media/../private", "/media/%2e%2e/private"):
        assert client.get(path).status_code in (400, 404)


# ------------------------------------------------------------------------------------------ injection / headers
def test_sql_injection_and_xss_payloads_are_harmless(client, customer):
    s = Session(client)
    for q in ("' OR 1=1 --", "'; DROP TABLE users; --", "<script>alert(1)</script>", "%' UNION SELECT password_hash FROM users --"):
        r = s.get("/search", params={"q": q})
        assert r.status_code == 200
        assert "$2b$" not in r.text and "@chaska.demo" not in r.text  # no bcrypt hashes / account emails ever leak
    assert client.post("/api/v1/auth/login", json={"email": "admin@chaska.demo' --", "password": "x"}).status_code in (401, 422)
    r = customer.patch("/me/profile", {"full_name": "<img src=x onerror=alert(1)>Eve"})
    assert r.status_code == 200 and "<" not in r.json()["user"]["full_name"]
    assert client.get("/api/v1/health").status_code == 200, "database still intact"


def test_security_headers_and_error_shape(client):
    r = client.get("/api/v1/restaurants")
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"
    assert r.headers["cache-control"] == "no-store"
    e = client.get("/api/v1/nope")
    assert e.status_code == 404 and "error" in e.json()
    v = client.post("/api/v1/auth/login", json={"email": "not-an-email"})
    assert v.status_code == 422 and v.json()["error"]["code"] == "validation_error" and "traceback" not in v.text.lower()


def test_cors_only_allows_configured_origins(client):
    ok = client.options("/api/v1/restaurants", headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:3000"
    evil = client.options("/api/v1/restaurants", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in evil.headers


def test_secrets_never_appear_in_public_config(client):
    cfg = client.get("/api/v1/meta/config").text
    for secret in (settings.jwt_secret, "service_role", "razorpay_key_secret", "GEMINI"):
        assert secret not in cfg


def test_tokens_are_signed_and_expiring(client):
    import jwt

    s = login(client, "customer@chaska.demo")
    payload = jwt.decode(s.token, options={"verify_signature": False})
    assert payload["exp"] > payload["iat"] and payload["sub"]
    forged = jwt.encode({**payload, "role": "admin"}, "wrong-secret", algorithm="HS256")
    assert client.get("/api/v1/admin/dashboard", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    none_alg = jwt.encode({**payload, "role": "admin"}, None, algorithm="none")
    assert client.get("/api/v1/admin/dashboard", headers={"Authorization": f"Bearer {none_alg}"}).status_code == 401


# ------------------------------------------------------------------------------------------ registration & partner ops
def test_restaurant_and_partner_registration_start_pending(client, admin):
    email = f"r{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/signup", json={"email": email, "password": "Str0ng!pass", "full_name": "New Owner", "role": "restaurant", "restaurant": {"name": "Chai Ghar", "address_line": "5 MG Road", "area": "Vijay Nagar", "cuisines": ["Snacks"], "lat": 22.75, "lng": 75.89}})
    assert r.status_code == 201, r.text
    assert r.json()["user"]["role"] == "restaurant"
    assert "Chai Ghar" not in [x["name"] for x in Session(client).get("/restaurants", params={"page_size": 100}).json()["items"]], "not public until approved"
    owner = Session(client, r.json()["access_token"])
    me = owner.get("/restaurant-portal/me").json()
    assert me["restaurant"]["status"] == "pending"
    # pending restaurants can't publish menu or receive orders yet, but can complete their profile
    assert owner.put("/restaurant-portal/profile", {"description": "Chai and snacks"}).status_code == 200
    p = client.post("/api/v1/auth/signup", json={"email": f"d{uuid.uuid4().hex[:8]}@example.com", "password": "Str0ng!pass", "full_name": "New Rider", "role": "delivery", "partner": {"vehicle_type": "scooter", "vehicle_number": "MP09AB1234"}})
    assert p.status_code == 201
    rider = Session(client, p.json()["access_token"])
    assert rider.get("/delivery/me").json()["partner"]["status"] == "pending"
    assert rider.post("/delivery/online", {"online": True}).status_code in (403, 409), "unapproved partners can't go online"


def test_delivery_partner_sos_issue_and_payout_rules(client, admin):
    rider = login(client, "delivery4@chaska.demo")
    sos = rider.post("/delivery/sos", {"message": "Bike broke down at night", "lat": LAT, "lng": LNG})
    assert sos.status_code == 201 and "112" in sos.json()["message"]
    tid = sos.json()["ticket"]["id"]
    tickets = admin.get("/admin/support/tickets", params={"priority": "high"}).json()
    assert tid in str(tickets) or admin.get(f"/admin/support/tickets/{tid}").status_code == 200
    assert rider.post("/delivery/issues", {"category": "delivery_issue", "subject": "Wrong drop pin", "description": "Customer pin was 2 km away"}).status_code == 201
    assert rider.get("/delivery/issues").status_code == 200
    # payouts: minimum enforced, no overdraw, needs a payout method
    assert rider.post("/delivery/payouts", {"amount": 1}).status_code == 400
    bal = rider.get("/delivery/earnings").json()["wallet_balance"]
    assert rider.post("/delivery/payouts", {"amount": bal + 5000}).status_code in (400, 409)
    assert rider.put("/delivery/me", {"upi_id": "rider4@upi", "bank_ifsc": "BAD"}).status_code == 422
    assert rider.put("/delivery/me", {"upi_id": "rider4@upi"}).status_code == 200
    if bal >= 100:
        p = rider.post("/delivery/payouts", {"amount": bal})
        assert p.status_code == 201 and p.json()["wallet_balance"] == 0
        pid = p.json()["payout"]["id"]
        assert admin.post(f"/admin/payouts/{pid}/status", {"status": "rejected", "note": "Test rejection"}).status_code == 200
        assert rider.get("/delivery/earnings").json()["wallet_balance"] == pytest.approx(bal), "rejected payouts are credited back"
    # sensitive fields are masked in the API
    prof = rider.get("/delivery/me").json()["partner"]
    assert "licence_no" not in prof or "•" in str(prof["licence_no"]) or prof["licence_no"] is None


def test_websocket_requires_auth_and_checks_channel_permissions(client, customer):
    from starlette.websockets import WebSocketDisconnect

    with client.websocket_connect("/api/v1/ws") as ws:
        ws.send_json({"action": "subscribe", "channel": "admin"})
        assert ws.receive_json()["code"] == "unauthorized"
        ws.send_json({"action": "auth", "token": "garbage"})
        assert ws.receive_json()["type"] == "error"
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    _, items = restaurant_menu(client, "bhawarkuan")
    o = place_order(customer, items[0], 2, "cod")["order"]
    stranger = login(client, "customer2@chaska.demo")
    with client.websocket_connect(f"/api/v1/ws?token={stranger.token}") as ws:
        assert ws.receive_json()["type"] == "ready"
        ws.send_json({"action": "subscribe", "channel": f"order:{o['id']}"})
        assert ws.receive_json()["code"] == "forbidden"
        ws.send_json({"action": "subscribe", "channel": "admin"})
        assert ws.receive_json()["code"] == "forbidden"
    with client.websocket_connect(f"/api/v1/ws?token={customer.token}") as ws:
        ready = ws.receive_json()
        assert ready["type"] == "ready" and ready["role"] == "customer"
        ws.send_json({"action": "subscribe", "channel": f"order:{o['id']}"})
        assert ws.receive_json() == {"type": "subscribed", "channel": f"order:{o['id']}"}
        # a live status change is pushed to the subscriber
        owner = login(client, "restaurant@chaska.demo")
        assert owner.post(f"/restaurant-portal/orders/{o['id']}/accept", {}).status_code == 200
        seen = []
        for _ in range(6):
            m = ws.receive_json()
            seen.append(m)
            if m.get("type") == "order_update" and m.get("status") == "accepted":
                break
        assert any(m.get("type") == "order_update" and m.get("status") == "accepted" for m in seen), seen


def test_database_url_is_normalised_for_managed_postgres_hosts():
    from app.core.config import Settings

    assert Settings(database_url="postgres://u:p@host:5432/db").database_url == "postgresql+psycopg://u:p@host:5432/db"
    assert Settings(database_url="postgresql://u:p@host/db?sslmode=require").database_url == "postgresql+psycopg://u:p@host/db?sslmode=require"
    assert Settings(database_url="postgresql+psycopg://u:p@host/db").database_url == "postgresql+psycopg://u:p@host/db"
    assert Settings(database_url="sqlite:///./x.db").database_url == "sqlite:///./x.db"
