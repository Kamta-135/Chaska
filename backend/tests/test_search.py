from tests.conftest import LAT, LNG, Session


def test_natural_language_budget_and_spice(client):
    s = Session(client)
    d = s.get("/search", params={"q": "spicy biryani under 300", "lat": LAT, "lng": LNG}).json()
    p = d["parsed"]
    assert p["budget_max"] == 300 and "biryani" in p["terms"] and p["spice_min"] >= 3
    dishes = d["dishes"]["items"]
    assert dishes, "expected biryani dishes"
    assert all(float(x["price"]) <= 300 for x in dishes)
    assert d["understood"], "understood chips are echoed back to the user"


def test_natural_language_diet_and_people(client):
    s = Session(client)
    d = s.get("/search", params={"q": "veg meal for 2 under 500", "lat": LAT, "lng": LNG}).json()
    assert d["parsed"]["diet"] == "veg" and d["parsed"]["people"] == 2 and d["parsed"]["budget_max"] == 500
    assert d["dishes"]["items"] and all(x["is_veg"] for x in d["dishes"]["items"])


def test_search_never_makes_medical_promises(client):
    s = Session(client)
    d = s.get("/search", params={"q": "diabetic friendly dessert", "lat": LAT, "lng": LNG}).json()
    blob = str(d).lower()
    assert "safe for diabet" not in blob and "cures" not in blob
    assert d["parsed"]["medical"] is True
    assert "always verify ingredients with the restaurant" in d["verify_notice"].lower()
    assert "medical" in d["safety_notice"].lower()


def test_food_listing_sort_filter_and_pagination(client):
    s = Session(client)
    cheap = s.get("/food", params={"sort": "price_low", "page_size": 8, "max_price": 150}).json()
    prices = [float(i["price"]) for i in cheap["items"]]
    assert prices == sorted(prices) and all(p <= 150 for p in prices)
    veg = s.get("/food", params={"diet": "veg", "page_size": 30}).json()["items"]
    assert veg and all(i["is_veg"] for i in veg)
    a = s.get("/food", params={"page": 1, "page_size": 10}).json()
    b = s.get("/food", params={"page": 2, "page_size": 10}).json()
    assert {i["id"] for i in a["items"]}.isdisjoint({i["id"] for i in b["items"]})


def test_suggest_and_history(client, customer):
    sug = customer.get("/search/suggest", params={"q": "bir"}).json()
    assert sug, "expected suggestions for 'bir'"
    customer.get("/search", params={"q": "paneer tikka"})
    hist = customer.get("/search/history").json()
    items = hist.get("items", hist)
    assert any("paneer" in (h if isinstance(h, str) else h.get("query", "")).lower() for h in items)
    assert customer.delete("/search/history").status_code in (200, 204)


def test_smart_budget_mode_returns_total_payable(client, customer):
    r = customer.post("/budget/suggest", {"budget": 400, "people": 2, "lat": LAT, "lng": LNG})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["options"], d
    for plan in d["options"]:
        total = float(plan["pricing"]["total"])  # what the customer actually pays: food + fees + taxes − discounts
        assert plan["fits_budget"] is True and total <= 400, plan
        assert plan["budget_left"] == round(400 - total, 2) or abs(plan["budget_left"] - (400 - total)) < 0.02
        assert plan["lines"], "each option lists what to order"
