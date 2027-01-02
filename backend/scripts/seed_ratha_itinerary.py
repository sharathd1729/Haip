"""Idempotent seed script for Ratha Retreat's Itinerary & Quotation Builder setup.

Dry run by default; pass `--apply` to write to the database.
Seeds ONLY the specified tenant (never mutates other workspaces):
  * itinerary_tenant_configs (Obsidian Black & Warm Ivory theme, caravans, rate card, inclusions, terms, footer)
  * itinerary_templates (all 8 curated South India circuits with lat/lng stops & day-by-day plans)

Usage:
    python3 scripts/seed_ratha_itinerary.py --tenant-slug ratha-retreat
    python3 scripts/seed_ratha_itinerary.py --tenant-slug ratha-retreat --apply
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.database import SessionLocal, set_tenant_context  # noqa: E402
from app.models.itinerary_builder import ItineraryTemplate, ItineraryTenantConfig  # noqa: E402
from app.models.tenant import Tenant  # noqa: E402

DATA_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "ratha_itinerary_seed.json")


def load_ratha_seed() -> dict:
    with open(DATA_PATH, encoding="utf-8") as fh:
        return json.load(fh)


def seed_tenant(db, tenant_id: str, *, apply: bool = False, data: dict | None = None) -> dict:
    payload = data or load_ratha_seed()
    summary = {"config": "unchanged", "templates_created": [], "templates_updated": []}

    cfg = db.query(ItineraryTenantConfig).filter_by(tenant_id=tenant_id).first()
    if cfg is None:
        summary["config"] = "created"
        if apply:
            cfg = ItineraryTenantConfig(
                id=str(uuid.uuid4()),
                tenant_id=tenant_id,
                origin_name=payload["origin_name"],
                origin_lat=str(payload["origin_lat"]),
                origin_lng=str(payload["origin_lng"]),
                theme_json=payload["theme"],
                pricing_rules_json=payload["pricing_rules"],
                inclusions_json=payload["inclusions"],
                terms_json=payload["terms"],
                caravans_json=payload["caravans"],
                contact_footer_json=payload["contact_footer"],
            )
            db.add(cfg)
            db.flush()
    else:
        summary["config"] = "updated"
        if apply:
            cfg.origin_name = payload["origin_name"]
            cfg.origin_lat = str(payload["origin_lat"])
            cfg.origin_lng = str(payload["origin_lng"])
            cfg.theme_json = payload["theme"]
            cfg.pricing_rules_json = payload["pricing_rules"]
            cfg.inclusions_json = payload["inclusions"]
            cfg.terms_json = payload["terms"]
            cfg.caravans_json = payload["caravans"]
            cfg.contact_footer_json = payload["contact_footer"]
            db.flush()

    for tpl_data in payload.get("templates", []):
        existing = db.query(ItineraryTemplate).filter_by(tenant_id=tenant_id, slug=tpl_data["slug"]).first()
        if existing is None:
            summary["templates_created"].append(tpl_data["slug"])
            if apply:
                db.add(ItineraryTemplate(
                    id=str(uuid.uuid4()),
                    tenant_id=tenant_id,
                    slug=tpl_data["slug"],
                    name=tpl_data["name"],
                    subtitle=tpl_data.get("subtitle", ""),
                    category=tpl_data.get("category", "circuit"),
                    stops_json=tpl_data.get("stops", []),
                    default_days=int(tpl_data.get("default_days", 2)),
                    days_json=tpl_data.get("days", []),
                    stay_type=tpl_data.get("stay_type", "partner_estate"),
                    default_parking_per_night=int(tpl_data.get("default_parking_per_night", 0)),
                    interstate=bool(tpl_data.get("interstate", False)),
                    default_permits_note=tpl_data.get("default_permits_note", ""),
                    hero_image_url=tpl_data.get("hero_image_url", ""),
                    is_active=True,
                    sort_order=int(tpl_data.get("sort_order", 0)),
                ))
        else:
            summary["templates_updated"].append(tpl_data["slug"])
            if apply:
                existing.name = tpl_data["name"]
                existing.subtitle = tpl_data.get("subtitle", "")
                existing.category = tpl_data.get("category", "circuit")
                existing.stops_json = tpl_data.get("stops", [])
                existing.default_days = int(tpl_data.get("default_days", 2))
                existing.days_json = tpl_data.get("days", [])
                existing.stay_type = tpl_data.get("stay_type", "partner_estate")
                existing.default_parking_per_night = int(tpl_data.get("default_parking_per_night", 0))
                existing.interstate = bool(tpl_data.get("interstate", False))
                existing.default_permits_note = tpl_data.get("default_permits_note", "")
                existing.sort_order = int(tpl_data.get("sort_order", 0))
                existing.is_active = True

    if apply:
        db.flush()
    return summary


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tenant-slug", required=True, help="Target tenant slug (e.g. ratha, rathaa, ratha-retreat)")
    ap.add_argument("--apply", action="store_true", help="Write changes to the database (default: dry run)")
    args = ap.parse_args()

    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            raise SystemExit(f"No tenant found with slug {args.tenant_slug!r}")
        set_tenant_context(db, tenant.id)
        summary = seed_tenant(db, tenant.id, apply=args.apply)
        if args.apply:
            db.commit()
            print(f"APPLIED for tenant {tenant.slug!r}: {json.dumps(summary, indent=2)}")
        else:
            db.rollback()
            print(f"DRY RUN for tenant {tenant.slug!r} (add --apply to write): {json.dumps(summary, indent=2)}")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
