import re, shutil, sys, time
import httpx
from sqlalchemy import select
from app.db.base import SessionLocal
from app.models import catalog
from app.services.storage import get_storage

key = input("Pixabay key paste karo aur Enter dabao: ").strip()
client = httpx.Client(timeout=30, follow_redirects=True)
storage, cache = get_storage(), {}
MEAT = re.compile(r"chicken|mutton|meat|fish|egg|pork|beef|ham|sausage|prawn|bacon", re.I)

def search(q, veg):
    if (q, veg) not in cache:
        for _ in range(3):
            time.sleep(0.8)
            r = client.get("https://pixabay.com/api/", params={"key": key, "q": q[:100], "image_type": "photo", "category": "food", "orientation": "horizontal", "safesearch": "true", "per_page": 20})
            if r.status_code != 429:
                break
            print("  limit, 60s ruk raha hoon"); time.sleep(60)
        if r.status_code != 200:
            sys.exit(f"Pixabay error {r.status_code}. Key check karo.")
        url = None
        for hit in r.json()["hits"]:
            if veg and MEAT.search(hit["tags"]):
                continue
            img = client.get(hit["webformatURL"])
            if img.status_code == 200:
                url = storage.public_url(storage.save(img.content, "public/food", "jpg", private=False))
                break
        cache[(q, veg)] = url
    return cache[(q, veg)]

def best(name, veg):
    w = re.findall(r"[A-Za-z]+", re.sub(r"\(.*?\)", "", name))
    for q in dict.fromkeys([" ".join(w), " ".join(w[-2:]), w[-1] if w else "food"]):
        url = search(q, veg)
        if url:
            return url

def mine(url):
    return not url or "food/" in url

shutil.copy("chaska.db", "chaska-backup.db")
with SessionLocal() as db:
    items = list(db.scalars(select(catalog.FoodItem)))
    jobs = [(x, "image_url", x.name, x.diet != "non_veg" and not MEAT.search(x.name)) for x in items]
    jobs += [(r, "cover_image", (r.cuisines or ["Indian"])[0] + " food", r.is_veg_only) for r in db.scalars(select(catalog.Restaurant))]
    jobs += [(c, "image_url", c.name.split("&")[0], True) for c in db.scalars(select(catalog.FoodCategory))]
    found = 0
    for i, (obj, field, name, veg) in enumerate(jobs, 1):
        if not mine(getattr(obj, field)):
            continue
        url = best(name, veg)
        setattr(obj, field, url)
        db.commit()
        found += bool(url)
        print(f"[{i}/{len(jobs)}] {name}{'' if url else '  (no photo)'}")
print("Ho gaya. Photos:", found, "of", len(jobs))
