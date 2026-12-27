"""Test harness: one seeded SQLite database per test session, real app, real routers.

Environment is configured *before* the app is imported so the global engine points at a throw-away file.
"""
from __future__ import annotations

import os
import tempfile
import uuid

_TMP = tempfile.mkdtemp(prefix="chaska-tests-")
os.environ.update(
    {
        # TEST_DATABASE_URL=postgresql+psycopg://... runs the very same suite on Postgres (must be an empty, disposable database)
        "DATABASE_URL": os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{_TMP}/test.db",
        "STORAGE_DIR": f"{_TMP}/storage",
        "DEMO_MODE": "true",
        "ENV": "test",
        "AUTH_PROVIDER": "local",
        "GEMINI_API_KEY": "",
        "SEED_ON_START": "true",
    }
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core.ratelimit import limiter  # noqa: E402
from app.main import app  # noqa: E402
from app.routers import public  # noqa: E402

PASSWORD = "Demo@1234"
# central Indore – every seeded restaurant delivers here
LAT, LNG = 22.7196, 75.8577


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:  # lifespan → create tables + seed
        # The suite must not depend on the wall clock: seeded kitchens have real opening hours, so make every one 24h
        # (opens == closes means "always open"). Tests about opening hours set their own hours explicitly.
        from sqlalchemy import update

        from app.db.base import SessionLocal
        from app.models import Restaurant

        with SessionLocal() as db:
            db.execute(update(Restaurant).values(opens_at="00:00", closes_at="00:00"))
            db.commit()
        yield c


@pytest.fixture(autouse=True)
def _reset_limits():
    limiter.reset()
    public.clear_caches()
    yield


class Session:
    """Tiny helper that keeps a bearer token and returns parsed JSON."""

    def __init__(self, client: TestClient, token: str | None = None, user: dict | None = None):
        self.c, self.token, self.user = client, token, user or {}

    @property
    def h(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"} if self.token else {}

    def get(self, url, **kw):
        return self.c.get("/api/v1" + url, headers=self.h, **kw)

    def post(self, url, json=None, **kw):
        return self.c.post("/api/v1" + url, json=json if json is not None else {}, headers=self.h, **kw)

    def put(self, url, json=None, **kw):
        return self.c.put("/api/v1" + url, json=json if json is not None else {}, headers=self.h, **kw)

    def patch(self, url, json=None, **kw):
        return self.c.patch("/api/v1" + url, json=json if json is not None else {}, headers=self.h, **kw)

    def delete(self, url, **kw):
        return self.c.delete("/api/v1" + url, headers=self.h, **kw)


def login(client, email: str, password: str = PASSWORD) -> Session:
    r = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    d = r.json()
    return Session(client, d["access_token"], d["user"])


@pytest.fixture()
def customer(client) -> Session:
    """A brand-new customer per test (isolated cart / orders / coins)."""
    email = f"t{uuid.uuid4().hex[:10]}@example.com"
    phone = "9" + str(uuid.uuid4().int)[:9]
    r = client.post("/api/v1/auth/signup", json={"email": email, "password": "Str0ng!pass", "full_name": "Test Customer", "phone": phone})
    assert r.status_code in (200, 201), r.text
    d = r.json()
    s = Session(client, d["access_token"], d["user"])
    a = s.post("/me/addresses", {"label": "home", "line1": "12 Test Lane", "area": "Rajwada", "lat": LAT, "lng": LNG, "pincode": "452002", "is_default": True, "contact_phone": phone})
    assert a.status_code in (200, 201), a.text
    s.address_id = a.json()["id"] if "id" in a.json() else a.json()["address"]["id"]
    return s


@pytest.fixture()
def admin(client) -> Session:
    return login(client, "admin@chaska.demo")


@pytest.fixture()
def owner(client) -> Session:
    return login(client, "restaurant@chaska.demo")


@pytest.fixture()
def rider(client) -> Session:
    return login(client, "delivery@chaska.demo")


# --------------------------------------------------------------------------- shared flow helpers
def restaurant_menu(client, slug: str = "bhawarkuan") -> tuple[str, list[dict]]:
    """(restaurant_id, available items) for a seeded restaurant."""
    s = Session(client)
    rs = s.get("/restaurants", params={"q": slug.replace("-", " ")}).json()["items"]
    rid = next(x["id"] for x in rs if x["slug"] == slug)
    m = s.get(f"/restaurants/{rid}").json()
    items = [i for sec in m["sections"] for i in sec["items"] if i["is_available"]]
    return rid, items


def fill_cart(s: Session, item: dict, qty: int = 1, **extra):
    r = s.post("/cart/items", {"food_item_id": item["id"], "quantity": qty, **extra})
    assert r.status_code == 201, r.text
    return r.json()


def place_order(s: Session, item: dict, qty: int = 3, method: str = "cod", **extra) -> dict:
    fill_cart(s, item, qty)
    r = s.post("/orders", {"address_id": s.address_id, "payment_method": method, **extra})
    assert r.status_code == 201, r.text
    return r.json()


def pay_mock(s: Session, placed: dict, outcome: str = "success"):  # outcome: success | failed
    pay = placed["payment"]["payment"]
    return s.post("/payments/verify", {"payment_id": pay["id"], "outcome": outcome})


def find_offered_rider(client, order_id: str) -> tuple[Session, dict]:
    """Dispatch offers the order to the nearest free partner – find whoever received it."""
    for n in range(2, 8):
        rd = login(client, f"delivery{n}@chaska.demo")
        rd.post("/delivery/online", {"online": True})
        for req in rd.get("/delivery/requests").json()["items"]:
            if req["order_id"] == order_id:
                return rd, req
    raise AssertionError("no delivery partner was offered the order")


@pytest.fixture()
def quiet_dispatch(client):
    """Dispatch is global (one open offer per partner), so tests that exercise it start from an empty pipeline."""
    from sqlalchemy import select

    from app.db.base import SessionLocal
    from app.models import DeliveryAssignment, Order

    with SessionLocal() as db:
        for a in db.scalars(select(DeliveryAssignment).where(DeliveryAssignment.status == "offered")):
            a.status = "cancelled"
        for o in db.scalars(select(Order).where(Order.status.in_(("accepted", "preparing", "ready")), Order.partner_id.is_(None))):
            o.status = "cancelled"
        db.commit()


def deliver_via_demo(s: Session, order_id: str, max_steps: int = 12) -> dict:
    """DEMO_MODE autopilot: plays restaurant + partner until the order is delivered."""
    for _ in range(max_steps):
        r = s.post(f"/demo/orders/{order_id}/advance")
        if r.status_code == 409 and r.json()["error"]["code"] == "order_finished":
            break
        assert r.status_code == 200, r.text
        if r.json().get("order", {}).get("status") == "delivered":
            break
    o = s.get(f"/orders/{order_id}").json()["order"]
    assert o["status"] == "delivered", o["status"]
    return o
