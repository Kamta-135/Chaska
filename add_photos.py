"""Fill empty dish/restaurant images with freely licensed photos from Wikimedia Commons.

Usage (from backend/):  python scripts/add_photos.py
Existing images are never overwritten. Credits are written to PHOTO_CREDITS.md.
"""
import html
import pathlib
import re
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import httpx
from sqlalchemy import select

from app.db.base import SessionLocal
from app.models import catalog
from app.services.storage import get_storage

API = "https://commons.wikimedia.org/w/api.php"
HEADERS = {"User-Agent": "ChaskaPhotoSetup/1.1 (https://github.com/Kamta-135; food delivery demo) httpx"}
OK_LICENSE = re.compile(r"^(cc0|public domain|cc by(-sa)? )", re.I)


def clean(value: str) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", "", value)).split())


def find(client: httpx.Client, term: str):
    """Return (image_bytes, credit_line) or None."""
    r = client.get(API, params={
        "action": "query", "format": "json", "generator": "search", "gsrnamespace": 6, "gsrlimit": 10,
        "gsrsearch": f"{term} filetype:bitmap", "prop": "imageinfo",
        "iiprop": "url|mime|extmetadata", "iiurlwidth": 960,
    })
    r.raise_for_status()
    pages = r.json().get("query", {}).get("pages", {}).values()
    for page in sorted(pages, key=lambda p: p.get("index", 0)):
        info = (page.get("imageinfo") or [{}])[0]
        meta = info.get("extmetadata", {})
        lic = meta.get("LicenseShortName", {}).get("value", "")
        if info.get("mime") != "image/jpeg" or not OK_LICENSE.match(lic):
            continue
        img = client.get(info.get("thumburl") or info["url"])
        if img.status_code != 200 or not img.content.startswith(b"\xff\xd8"):
            continue
        author = clean(meta.get("Artist", {}).get("value", "")) or "Unknown"
        return img.content, f"{author}, {lic}, {info['descriptionurl']}"
    return None


def main() -> None:
    storage, cache, credits, missing = get_storage(), {}, [], []
    skipped = 0
    with SessionLocal() as db, httpx.Client(headers=HEADERS, timeout=30, follow_redirects=True) as client:
        jobs = [(x, "image_url", f"{x.name} food") for x in db.scalars(select(catalog.FoodItem))]
        jobs += [(x, "cover_image", f"{(x.cuisines or ['Indian'])[0]} food dish") for x in db.scalars(select(catalog.Restaurant))]
        jobs += [(x, "image_url", f"{x.name} food") for x in db.scalars(select(catalog.FoodCategory))]
        for i, (obj, field, term) in enumerate(jobs, 1):
            if getattr(obj, field):
                continue
            key = term.lower()
            if key not in cache:
                try:
                    hit = find(client, term)
                    if hit:
                        path = storage.save(hit[0], "public/food", "jpg", private=False)
                        cache[key] = storage.public_url(path)
                        credits.append(f"- {obj.name}: {hit[1]}")
                    else:
                        cache[key] = None
                except httpx.HTTPError as exc:
                    if getattr(getattr(exc, "response", None), "status_code", None) in (403, 429):
                        print(f"Wikimedia blocked the request. Its message: {exc.response.text[:300]}")
                        break
                    skipped += 1
                    print(f"  skipped {obj.name}: {exc}")
                    continue
                time.sleep(1)
            if cache[key]:
                setattr(obj, field, cache[key])
                db.commit()
            else:
                missing.append(obj.name)
            print(f"[{i}/{len(jobs)}] {obj.name}")
    if credits:
        with open("PHOTO_CREDITS.md", "a", encoding="utf-8") as f:
            f.write("\n".join(credits) + "\n")
    print(f"Done. New photos: {len(credits)}. No photo found: {len(missing)}. Skipped on errors: {skipped}")


if __name__ == "__main__":
    main()
