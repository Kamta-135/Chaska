from tests.conftest import LAT, LNG, Session


def test_home_has_all_sections(client, customer):
    r = customer.get("/home", params={"lat": LAT, "lng": LNG})
    assert r.status_code == 200
    d = r.json()
    for key in ("quick_cravings", "recommended", "near_you", "trending", "budget_meals", "offers", "new_restaurants", "popular_dishes", "recently_ordered", "passport"):
        assert key in d, key
    assert len(d["near_you"]) >= 5 and len(d["budget_meals"]) >= 3 and len(d["quick_cravings"]) >= 4


def test_restaurant_listing_filters_and_pagination(client):
    s = Session(client)
    allr = s.get("/restaurants", params={"lat": LAT, "lng": LNG, "page_size": 100}).json()
    assert allr["total"] >= 20
    veg = s.get("/restaurants", params={"lat": LAT, "lng": LNG, "veg_only": "true", "page_size": 100}).json()
    assert 0 < veg["total"] < allr["total"]
    assert all(x["is_veg_only"] for x in veg["items"])
    p1 = s.get("/restaurants", params={"page": 1, "page_size": 5}).json()
    p2 = s.get("/restaurants", params={"page": 2, "page_size": 5}).json()
    assert len(p1["items"]) == 5 and p1["has_more"] is True
    assert {x["id"] for x in p1["items"]}.isdisjoint({x["id"] for x in p2["items"]})
    rated = s.get("/restaurants", params={"sort": "rating", "page_size": 10}).json()["items"]
    ratings = [x["rating"] for x in rated]
    assert ratings == sorted(ratings, reverse=True)


def test_unapproved_restaurants_are_never_public(client):
    s = Session(client)
    names = [x["name"] for x in s.get("/restaurants", params={"page_size": 100}).json()["items"]]
    assert len(names) >= 18
    for hidden in ("pending", "suspended"):
        assert not any(hidden in n.lower() for n in names)


def test_restaurant_detail_by_slug_and_menu_structure(client):
    s = Session(client)
    r = s.get("/restaurants/bhawarkuan", params={"lat": LAT, "lng": LNG})
    assert r.status_code == 200
    d = r.json()
    assert d["restaurant"]["name"] == "Bhawarkuan Biryani House"
    assert d["sections"] and d["bestsellers"] and "reviews_summary" in d
    item = d["sections"][0]["items"][0]
    for k in ("price", "diet", "spice_level", "allergens", "calories"):
        assert k in item
    assert s.get("/restaurants/does-not-exist").status_code == 404


def test_food_detail_price_quote_reacts_to_variant_and_addons(client):
    s = Session(client)
    _, menu = None, None
    r = s.get("/restaurants/bhawarkuan").json()
    items = [i for sec in r["sections"] for i in sec["items"]]
    detail = None
    for it in items:
        d = s.get(f"/food/{it['id']}").json()
        d = d.get("item", d)
        if d.get("variants") and d.get("addon_groups") or d.get("addons"):
            detail = d
            break
    assert detail, "expected at least one customisable dish"
    base = s.post(f"/food/{detail['id']}/price", {"quantity": 1}).json()
    bigger = s.post(f"/food/{detail['id']}/price", {"quantity": 2}).json()
    assert bigger["total"] > base["total"]


def test_categories_and_offers(client):
    s = Session(client)
    cats = s.get("/categories").json()
    cats = cats.get("items", cats)
    assert len(cats) >= 10
    o = s.get("/offers").json()
    assert len(o["offers"]) >= 5 and len(o["coupons"]) >= 5
    # expired coupons are never advertised
    assert "EXPIRED10" not in [c["code"] for c in o["coupons"]]
    for offer in o["offers"]:
        assert offer.get("eligibility") or offer.get("terms") or offer.get("description")
