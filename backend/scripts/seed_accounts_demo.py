"""Add (or replace) the Accounts demo data in an already-seeded LOCAL demo workspace, without wiping anything else.

    cd backend && python scripts/seed_accounts_demo.py --tenant-slug demo-caravans          # dry run: says what it would do
    cd backend && python scripts/seed_accounts_demo.py --tenant-slug demo-caravans --apply

Refuses anything but a local development database (the same check as seed_local_demo.py). Only rows marked by
scripts/_demo_accounts.py are replaced.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tenant-slug", required=True)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    from app.core.config import settings
    from seed_local_demo import assert_local_target
    assert_local_target(settings.DATABASE_URL, settings.ENVIRONMENT)

    from app.core.database import SessionLocal
    from app.models.tenant import Tenant
    from app.models.user import User, UserRole
    import _demo_accounts

    db = SessionLocal()
    try:
        tenant = db.query(Tenant).filter_by(slug=args.tenant_slug).first()
        if tenant is None:
            raise SystemExit(f"No workspace with slug {args.tenant_slug!r}.")
        owner = db.query(User).filter_by(tenant_id=tenant.id, role=UserRole.OWNER).first()
        if owner is None:
            raise SystemExit("That workspace has no owner.")
        if not args.apply:
            print(f"Dry run: would replace the Accounts demo rows of {tenant.name} ({tenant.business_type}). Add --apply.")
            return
        print(_demo_accounts.seed(db, tenant, owner))
    finally:
        db.close()


if __name__ == "__main__":
    main()
