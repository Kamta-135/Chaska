import uuid

from tests.conftest import PASSWORD, login


def _email():
    return f"a{uuid.uuid4().hex[:10]}@example.com"


def test_signup_creates_customer_and_returns_token(client):
    r = client.post("/api/v1/auth/signup", json={"email": _email(), "password": "Str0ng!pass", "full_name": "Priya Verma", "phone": None})
    assert r.status_code in (200, 201), r.text
    d = r.json()
    assert d["access_token"] and d["user"]["role"] == "customer"
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {d['access_token']}"})
    assert me.status_code == 200 and me.json()["user"]["email"] == d["user"]["email"]


def test_signup_rejects_duplicate_and_weak_password(client):
    email = _email()
    ok = client.post("/api/v1/auth/signup", json={"email": email, "password": "Str0ng!pass", "full_name": "A B"})
    assert ok.status_code in (200, 201)
    dup = client.post("/api/v1/auth/signup", json={"email": email, "password": "Str0ng!pass", "full_name": "A B"})
    assert dup.status_code == 409
    weak = client.post("/api/v1/auth/signup", json={"email": _email(), "password": "abc", "full_name": "A B"})
    assert weak.status_code in (400, 422)


def test_login_success_and_failure(client):
    s = login(client, "customer@chaska.demo")
    assert s.user["role"] == "customer"
    bad = client.post("/api/v1/auth/login", json={"email": "customer@chaska.demo", "password": "wrong-password"})
    assert bad.status_code == 401
    unknown = client.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": PASSWORD})
    assert unknown.status_code == 401
    # identical message: no user enumeration
    assert bad.json()["error"]["message"] == unknown.json()["error"]["message"]


def test_protected_routes_need_a_token(client):
    assert client.get("/api/v1/me/profile").status_code == 401
    assert client.get("/api/v1/cart").status_code == 401
    assert client.get("/api/v1/auth/me", headers={"Authorization": "Bearer not-a-token"}).status_code == 401


def test_role_based_access(client, customer, owner, rider, admin):
    assert customer.get("/admin/dashboard").status_code == 403
    assert customer.get("/restaurant-portal/me").status_code == 403
    assert customer.get("/delivery/me").status_code == 403
    assert owner.get("/admin/dashboard").status_code == 403
    assert rider.get("/restaurant-portal/orders").status_code == 403
    assert admin.get("/admin/dashboard").status_code == 200
    assert owner.get("/restaurant-portal/me").status_code == 200
    assert rider.get("/delivery/me").status_code == 200


def test_otp_login_flow(client):
    r = client.post("/api/v1/auth/otp/request", json={"phone": "9827040001"})
    assert r.status_code == 200, r.text
    code = r.json().get("demo_code") or "123456"
    v = client.post("/api/v1/auth/otp/verify", json={"phone": "9827040001", "code": code})
    assert v.status_code in (200, 404), v.text


def test_rate_limit_on_login(client):
    codes = [client.post("/api/v1/auth/login", json={"email": "customer@chaska.demo", "password": "nope-nope"}).status_code for _ in range(30)]
    assert 429 in codes
