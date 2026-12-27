"""Maps abstraction: geocoding, reverse geocoding, distance and route geometry.

`DemoMaps` needs no keys (built-in Indore gazetteer + haversine + synthetic street-grid routes).
`GoogleMaps` / `MapboxMaps` call the real APIs when keys are configured and fall back to demo results on error.
"""
from __future__ import annotations

import logging
import math
from dataclasses import dataclass
from typing import Protocol

import httpx

from app.core.config import settings

log = logging.getLogger("chaska.maps")


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def road_km(lat1: float, lng1: float, lat2: float, lng2: float, factor: float = 1.3) -> float:
    return round(haversine_km(lat1, lng1, lat2, lng2) * factor, 2)


@dataclass
class Place:
    name: str
    lat: float
    lng: float
    city: str = "Indore"
    state: str = "Madhya Pradesh"
    pincode: str | None = None

    def to_dict(self) -> dict:
        return {"name": self.name, "lat": self.lat, "lng": self.lng, "city": self.city, "state": self.state, "pincode": self.pincode}


GAZETTEER: list[Place] = [
    Place("Vijay Nagar", 22.7533, 75.8937, pincode="452010"),
    Place("Scheme No. 78", 22.7510, 75.8890, pincode="452010"),
    Place("Palasia", 22.7244, 75.8839, pincode="452001"),
    Place("Rajwada", 22.7186, 75.8557, pincode="452002"),
    Place("Sarafa Bazaar", 22.7178, 75.8549, pincode="452002"),
    Place("Bhawarkuan", 22.6970, 75.8690, pincode="452001"),
    Place("Geeta Bhawan", 22.7195, 75.8770, pincode="452001"),
    Place("Race Course Road", 22.7230, 75.8730, pincode="452003"),
    Place("Annapurna Road", 22.6980, 75.8330, pincode="452009"),
    Place("Saket Nagar", 22.7080, 75.9000, pincode="452018"),
    Place("MR-10", 22.7570, 75.8830, pincode="452010"),
    Place("Bhanwarkua Square", 22.6965, 75.8697, pincode="452001"),
    Place("Rau", 22.6350, 75.8090, pincode="453331"),
    Place("Silicon City", 22.6560, 75.8360, pincode="452012"),
    Place("Sudama Nagar", 22.6930, 75.8180, pincode="452009"),
    Place("Khajrana", 22.7360, 75.9040, pincode="452016"),
    Place("Indore Airport Road", 22.7220, 75.8010, pincode="452005"),
]


class MapsProvider(Protocol):
    name: str

    def autocomplete(self, query: str, limit: int = 6) -> list[Place]: ...
    def reverse(self, lat: float, lng: float) -> Place: ...
    def route(self, a: tuple[float, float], b: tuple[float, float]) -> dict: ...


def _grid_route(a: tuple[float, float], b: tuple[float, float]) -> list[list[float]]:
    """Synthetic 'street grid' polyline: two elbows so routes look like real roads on the demo map."""
    (la, ga), (lb, gb) = a, b
    mid_g = ga + (gb - ga) * 0.55
    mid_l = la + (lb - la) * 0.5
    return [[la, ga], [la, mid_g], [mid_l, mid_g], [lb, mid_g], [lb, gb]]


class DemoMaps:
    name = "demo"

    def autocomplete(self, query: str, limit: int = 6) -> list[Place]:
        q = query.strip().lower()
        if not q:
            return GAZETTEER[:limit]
        starts = [p for p in GAZETTEER if p.name.lower().startswith(q)]
        contains = [p for p in GAZETTEER if q in p.name.lower() and p not in starts]
        return (starts + contains)[:limit]

    def reverse(self, lat: float, lng: float) -> Place:
        best = min(GAZETTEER, key=lambda p: haversine_km(lat, lng, p.lat, p.lng))
        return Place(best.name, lat, lng, best.city, best.state, best.pincode)

    def route(self, a, b) -> dict:
        d = road_km(a[0], a[1], b[0], b[1])
        return {"distance_km": d, "duration_min": max(2, round(d / 18 * 60)), "polyline": _grid_route(a, b), "provider": self.name}


def _decode_polyline(s: str) -> list[list[float]]:
    pts, idx, lat, lng = [], 0, 0, 0
    while idx < len(s):
        for coord in (0, 1):
            shift = result = 0
            while True:
                b = ord(s[idx]) - 63
                idx += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if result & 1 else result >> 1
            if coord == 0:
                lat += delta
            else:
                lng += delta
        pts.append([lat / 1e5, lng / 1e5])
    return pts


class GoogleMaps(DemoMaps):
    name = "google"

    def autocomplete(self, query, limit=6):
        try:
            r = httpx.get(
                "https://maps.googleapis.com/maps/api/geocode/json",
                params={"address": f"{query}, {settings.default_city}", "key": settings.google_maps_api_key, "region": "in"},
                timeout=6,
            ).json()
            out = []
            for res in r.get("results", [])[:limit]:
                loc = res["geometry"]["location"]
                out.append(Place(res["formatted_address"].split(",")[0], loc["lat"], loc["lng"], settings.default_city))
            return out or super().autocomplete(query, limit)
        except Exception:
            log.exception("google autocomplete failed")
            return super().autocomplete(query, limit)

    def route(self, a, b):
        try:
            r = httpx.get(
                "https://maps.googleapis.com/maps/api/directions/json",
                params={"origin": f"{a[0]},{a[1]}", "destination": f"{b[0]},{b[1]}", "key": settings.google_maps_api_key, "mode": "driving"},
                timeout=6,
            ).json()
            leg = r["routes"][0]["legs"][0]
            return {
                "distance_km": round(leg["distance"]["value"] / 1000, 2),
                "duration_min": max(1, round(leg["duration"]["value"] / 60)),
                "polyline": _decode_polyline(r["routes"][0]["overview_polyline"]["points"]),
                "provider": self.name,
            }
        except Exception:
            log.exception("google route failed")
            return super().route(a, b)


class MapboxMaps(DemoMaps):
    name = "mapbox"

    def autocomplete(self, query, limit=6):
        try:
            r = httpx.get(
                f"https://api.mapbox.com/geocoding/v5/mapbox.places/{query}.json",
                params={"access_token": settings.mapbox_token, "country": "in", "limit": limit, "proximity": f"{settings.default_lng},{settings.default_lat}"},
                timeout=6,
            ).json()
            return [Place(f["text"], f["center"][1], f["center"][0], settings.default_city) for f in r.get("features", [])] or super().autocomplete(query, limit)
        except Exception:
            log.exception("mapbox autocomplete failed")
            return super().autocomplete(query, limit)

    def route(self, a, b):
        try:
            r = httpx.get(
                f"https://api.mapbox.com/directions/v5/mapbox/driving/{a[1]},{a[0]};{b[1]},{b[0]}",
                params={"access_token": settings.mapbox_token, "geometries": "geojson", "overview": "full"},
                timeout=6,
            ).json()
            rt = r["routes"][0]
            return {
                "distance_km": round(rt["distance"] / 1000, 2),
                "duration_min": max(1, round(rt["duration"] / 60)),
                "polyline": [[c[1], c[0]] for c in rt["geometry"]["coordinates"]],
                "provider": self.name,
            }
        except Exception:
            log.exception("mapbox route failed")
            return super().route(a, b)


def get_maps() -> MapsProvider:
    if settings.demo_mode or settings.maps_provider == "demo":
        return DemoMaps()
    if settings.maps_provider == "google" and settings.google_maps_api_key:
        return GoogleMaps()
    if settings.maps_provider == "mapbox" and settings.mapbox_token:
        return MapboxMaps()
    return DemoMaps()


def lerp_point(polyline: list[list[float]], t: float) -> tuple[float, float]:
    """Point at fraction t (0..1) along a polyline, by length."""
    t = max(0.0, min(1.0, t))
    if len(polyline) == 1:
        return polyline[0][0], polyline[0][1]
    segs = [(polyline[i], polyline[i + 1], haversine_km(polyline[i][0], polyline[i][1], polyline[i + 1][0], polyline[i + 1][1])) for i in range(len(polyline) - 1)]
    total = sum(s[2] for s in segs) or 1e-9
    target, acc = t * total, 0.0
    for p, q, ln in segs:
        if acc + ln >= target:
            f = (target - acc) / (ln or 1e-9)
            return p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f
        acc += ln
    return polyline[-1][0], polyline[-1][1]
