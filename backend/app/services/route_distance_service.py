"""Free OpenStreetMap + Nominatim + OSRM Route Distance Service.

Zero Google Maps API billing:
  * Resolves stop coordinates via built-in South India lookup first, then Nominatim (Redis-cached).
  * Computes exact round-trip KM, leg-by-leg KM, drive hours, and GeoJSON LineString polyline via OSRM
    (https://router.project-osrm.org), Redis-cached for 7 days.
  * Automatically falls back to Haversine × 1.28 road-factor estimate when offline or if OSRM times out.
"""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any

import httpx
import structlog

from app.core.cache import get_cached, set_cached
from app.core.config import settings

log = structlog.get_logger()


def live_routing_enabled() -> bool:
    """True when read-only Nominatim/OSRM calls are allowed (real mode OR ALLOW_LIVE_ROUTING=true)."""
    return settings.EXTERNAL_SERVICES != "fake" or bool(settings.ALLOW_LIVE_ROUTING)


ROAD_FACTOR = 1.28
AVG_CARAVAN_SPEED_KMPH = 52.0
OSRM_BASE_URL = "https://router.project-osrm.org"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
CACHE_TTL_SECONDS = 7 * 24 * 3600
REQUEST_TIMEOUT_S = 5.0
USER_AGENT = "HAIP-Itinerary-Builder/1.0 (+https://genhaip.com)"

# Built-in reference coordinates for instant offline resolution (generic geographic constants).
KNOWN_PLACES: dict[str, tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "bangalore": (12.9716, 77.5946),
    "udupi": (13.3409, 74.7421),
    "kaup": (13.2255, 74.7376),
    "kapu": (13.2255, 74.7376),
    "malpe": (13.3507, 74.7037),
    "maravanthe": (13.7026, 74.6443),
    "mangaluru": (12.9141, 74.8560),
    "mangalore": (12.9141, 74.8560),
    "mulki": (13.0913, 74.7939),
    "bheemeshwari": (12.3137, 77.2724),
    "bhimeshwari": (12.3137, 77.2724),
    "chikkamagaluru": (13.3161, 75.7720),
    "chikmagalur": (13.3161, 75.7720),
    "mullayanagiri": (13.3909, 75.7213),
    "belur": (13.1623, 75.8648),
    "tirupati": (13.6288, 79.4192),
    "tirumala": (13.6833, 79.3472),
    "kabini": (11.9306, 76.2697),
    "bandipur": (11.6664, 76.6290),
    "nagarhole": (12.0314, 76.1207),
    "mysuru": (12.2958, 76.6394),
    "mysore": (12.2958, 76.6394),
    "krs": (12.4244, 76.5724),
    "coorg": (12.4244, 75.7382),
    "madikeri": (12.4244, 75.7382),
    "virajpet": (12.1965, 75.8035),
    "kushalnagar": (12.4601, 75.9597),
    "jog falls": (14.2294, 74.8124),
    "sagars": (14.1670, 75.0290),
    "sagara": (14.1670, 75.0290),
    "sharavati": (14.2294, 74.8124),
    "gokarna": (14.5479, 74.3188),
    "karwar": (14.8136, 74.1297),
    "hyderabad": (17.3850, 78.4867),
    "kurnool": (15.8281, 78.0373),
    "anantapur": (14.6819, 77.6006),
    "wayanad": (11.6854, 76.1320),
    "hampi": (15.3350, 76.4600),
    "ooty": (11.4102, 76.6950),
    "sakleshpur": (12.9442, 75.7866),
    "dandeli": (15.2361, 74.6173),
    "goa": (15.2993, 74.1240),
    "chennai": (13.0827, 80.2707),
    "ecr": (12.8996, 80.2496),
    "ecr beach": (12.7850, 80.2528),
    "east coast road": (12.7850, 80.2528),
    "kovalam": (12.7850, 80.2528),
    "kovalam beach": (12.7850, 80.2528),
    "neelankarai": (12.9492, 80.2557),
    "injambakkam": (12.9200, 80.2520),
    "mahabalipuram": (12.6208, 80.1945),
    "mamallapuram": (12.6208, 80.1945),
    "besant nagar": (13.0003, 80.2667),
    "marina beach": (13.0500, 80.2824),
    "pondicherry": (11.9416, 79.8083),
    "puducherry": (11.9416, 79.8083),
    "auroville": (12.0070, 79.8106),
    "yelagiri": (12.5784, 78.6416),
    "yercaud": (11.7753, 78.2093),
    "kodaikanal": (10.2381, 77.4892),
    "munnar": (10.0889, 77.0595),
    "alleppey": (9.4981, 76.3388),
    "kochi": (9.9312, 76.2673),
    "varkala": (8.7379, 76.7163),
    "bekal": (12.3924, 75.0332),
    "murudeshwar": (14.0940, 74.4845),
    "kumta": (14.4289, 74.4189),
    "agumbe": (13.5027, 75.0903),
    "kudremukh": (13.2133, 75.2533),
    "horsley hills": (13.6508, 78.3967),
    "gandikota": (14.8152, 78.2861),
    "rameswaram": (9.2876, 79.3129),
    "madurai": (9.9252, 78.1198),
    "coimbatore": (11.0168, 76.9558),
    "lepakshi": (13.8027, 77.6094),
    "nandi hills": (13.3702, 77.6835),
    "bheemeshwari nature camp": (12.3137, 77.2724),
    "shivanasamudra": (12.2997, 77.1773),
    "br hills": (11.9961, 77.1369),
    "coonoor": (11.3530, 76.7959),
    "kotagiri": (11.4218, 76.8617),
}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in km between two WGS84 points."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(min(1.0, a)))


def _lookup_known_place(name: str) -> tuple[float, float] | None:
    low = name.strip().lower()
    if low in KNOWN_PLACES:
        return KNOWN_PLACES[low]
    for key, coords in KNOWN_PLACES.items():
        if key in low:
            return coords
    return None


def geocode_place(name: str) -> tuple[float, float] | None:
    """Resolve a place name to (lat, lng) using built-in lookup -> Redis -> Nominatim."""
    if not name or not name.strip():
        return None
    known = _lookup_known_place(name)
    if known is not None:
        return known
    ckey = "haip:geo:" + hashlib.sha256(name.strip().lower().encode()).hexdigest()[:16]
    cached = get_cached(ckey)
    if isinstance(cached, dict) and "lat" in cached and "lng" in cached:
        return (float(cached["lat"]), float(cached["lng"]))
    try:
        with httpx.Client(timeout=REQUEST_TIMEOUT_S, headers={"User-Agent": USER_AGENT}) as client:
            resp = client.get(
                NOMINATIM_URL,
                params={"q": f"{name.strip()}, India", "format": "json", "limit": 1},
            )
            if resp.status_code == 200:
                rows = resp.json()
                if isinstance(rows, list) and rows:
                    lat, lng = float(rows[0]["lat"]), float(rows[0]["lon"])
                    set_cached(ckey, {"lat": lat, "lng": lng}, ttl=CACHE_TTL_SECONDS)
                    return (lat, lng)
    except Exception as exc:  # noqa: BLE001 -- graceful offline fallback
        log.debug("nominatim_geocode_failed", place=name[:60], error=type(exc).__name__)
    return None


def _build_haversine_result(points: list[dict[str, Any]]) -> dict[str, Any]:
    legs: list[dict[str, Any]] = []
    coords: list[list[float]] = []
    total_km = 0.0
    total_hours = 0.0
    for idx in range(len(points) - 1):
        a, b = points[idx], points[idx + 1]
        dist = haversine_km(a["lat"], a["lng"], b["lat"], b["lng"]) * ROAD_FACTOR
        hrs = dist / AVG_CARAVAN_SPEED_KMPH
        total_km += dist
        total_hours += hrs
        legs.append(
            {
                "from": a["name"],
                "to": b["name"],
                "km": round(dist, 1),
                "drive_hours": round(hrs, 2),
            }
        )
    for pt in points:
        coords.append([round(pt["lng"], 5), round(pt["lat"], 5)])
    return {
        "source": "fallback_haversine",
        "road_factor": ROAD_FACTOR,
        "total_km": int(round(total_km)),
        "total_drive_hours": round(total_hours, 2),
        "legs": legs,
        "resolved_stops": points,
        "geometry": {
            "type": "LineString",
            "coordinates": coords,
        },
    }


def _fetch_osrm(points: list[dict[str, Any]]) -> dict[str, Any] | None:
    coord_str = ";".join(f"{pt['lng']:.5f},{pt['lat']:.5f}" for pt in points)
    url = f"{OSRM_BASE_URL}/route/v1/driving/{coord_str}"
    try:
        with httpx.Client(timeout=REQUEST_TIMEOUT_S, headers={"User-Agent": USER_AGENT}) as client:
            resp = client.get(url, params={"overview": "simplified", "geometries": "geojson", "steps": "false"})
            if resp.status_code != 200:
                return None
            data = resp.json()
            routes = data.get("routes") or []
            if not routes:
                return None
            route = routes[0]
            raw_legs = route.get("legs") or []
            legs = []
            for idx, rleg in enumerate(raw_legs):
                if idx + 1 >= len(points):
                    break
                km = float(rleg.get("distance", 0)) / 1000.0
                hrs = float(rleg.get("duration", 0)) / 3600.0
                legs.append(
                    {
                        "from": points[idx]["name"],
                        "to": points[idx + 1]["name"],
                        "km": round(km, 1),
                        "drive_hours": round(hrs, 2),
                    }
                )
            return {
                "source": "osrm",
                "road_factor": 1.0,
                "total_km": int(round(float(route.get("distance", 0)) / 1000.0)),
                "total_drive_hours": round(float(route.get("duration", 0)) / 3600.0, 2),
                "legs": legs,
                "resolved_stops": points,
                "geometry": route.get("geometry")
                or {
                    "type": "LineString",
                    "coordinates": [[round(p["lng"], 5), round(p["lat"], 5)] for p in points],
                },
            }
    except Exception as exc:  # noqa: BLE001 -- fallback cleanly to Haversine
        log.debug("osrm_route_failed", error=type(exc).__name__)
        return None


def compute_route_distance(
    *,
    origin_name: str,
    origin_lat: float,
    origin_lng: float,
    stops: list[dict[str, Any]],
    round_trip: bool = True,
    allow_network: bool = True,
) -> dict[str, Any]:
    """Compute leg-by-leg and round-trip distance + GeoJSON polyline.

    Caches result in Redis keyed by rounded waypoint coordinates.
    """
    allow_net = bool(allow_network and live_routing_enabled())
    points: list[dict[str, Any]] = [
        {"name": origin_name or "Origin", "lat": float(origin_lat), "lng": float(origin_lng), "is_origin": True}
    ]
    unresolved: list[str] = []
    for st in stops or []:
        name = str(st.get("name") or "").strip()
        if not name:
            continue
        lat, lng = st.get("lat"), st.get("lng")
        if lat is None or lng is None:
            resolved = _lookup_known_place(name) if not allow_net else geocode_place(name)
            if resolved is None:
                unresolved.append(name)
                continue
            lat, lng = resolved
        points.append(
            {
                "name": name,
                "lat": float(lat),
                "lng": float(lng),
                "overnight": bool(st.get("overnight", False)),
                "notes": str(st.get("notes") or ""),
            }
        )

    if round_trip and len(points) > 1:
        points.append(
            {
                "name": origin_name or "Origin",
                "lat": float(origin_lat),
                "lng": float(origin_lng),
                "is_return": True,
            }
        )

    if len(points) < 2:
        return {
            "source": "empty",
            "road_factor": 1.0,
            "total_km": 0,
            "total_drive_hours": 0.0,
            "legs": [],
            "resolved_stops": points,
            "unresolved_stops": unresolved,
            "geometry": {"type": "LineString", "coordinates": [[float(origin_lng), float(origin_lat)]]},
        }

    cache_sig = json.dumps(
        [(round(p["lat"], 4), round(p["lng"], 4)) for p in points],
        separators=(",", ":"),
    )
    ckey = "haip:route:" + hashlib.sha256(cache_sig.encode()).hexdigest()[:16]
    if allow_net:
        cached = get_cached(ckey)
        if isinstance(cached, dict) and "total_km" in cached:
            cached["unresolved_stops"] = unresolved
            return cached

    result = _fetch_osrm(points) if allow_net else None
    if result is None:
        result = _build_haversine_result(points)
    result["unresolved_stops"] = unresolved
    if allow_net and result["source"] == "osrm":
        set_cached(ckey, result, ttl=CACHE_TTL_SECONDS)
    return result
