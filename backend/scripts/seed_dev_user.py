"""
Dev seed script — creates a demo@haip.app user for local development.

This replaces the removed "demo" / "owner-bypass" token hack.
Run once after `docker compose up`:

    DEMO_PASSWORD=... python scripts/seed_dev_user.py

(If DEMO_PASSWORD is unset outside production, generates a random one-time password and prints it once.)
Login at http://localhost:3000.
"""
import os
import secrets
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from app.core.database import SessionLocal
from app.core.security import get_password_hash

DEMO_EMAIL = "demo@haip.app"
DEMO_TENANT_SLUG = "demo"


def _seed_password() -> tuple[str, bool]:
    """Return (password, generated). Never falls back to a hardcoded password."""
    env_pw = os.environ.get("DEMO_PASSWORD", "").strip()
    if env_pw:
        return env_pw, False
    if os.environ.get("ENVIRONMENT", "").lower() == "production":
        raise RuntimeError("DEMO_PASSWORD must be set when running seed_dev_user.py in production.")
    return secrets.token_urlsafe(18), True


def run():
    db = SessionLocal()
    try:
        from app.models.tenant import Tenant
        from app.models.user import User, UserRole

        # ── Tenant ──────────────────────────────────────────────────────────────
        tenant = db.query(Tenant).filter_by(slug=DEMO_TENANT_SLUG).first()
        if not tenant:
            tenant = Tenant(
                id=str(uuid.uuid4()),
                name="HAIP Demo",
                slug=DEMO_TENANT_SLUG,
                plan="growth",
                brand_name="HAIP Demo",
            )
            db.add(tenant)
            db.flush()
            print(f"✓ Tenant created: {tenant.id}")
        else:
            print(f"✓ Tenant already exists: {tenant.id}")

        # ── User ─────────────────────────────────────────────────────────────────
        user = db.query(User).filter_by(email=DEMO_EMAIL).first()
        created = False
        pw_generated = False
        demo_pw = None
        if not user:
            demo_pw, pw_generated = _seed_password()
            user = User(
                id=str(uuid.uuid4()),
                tenant_id=tenant.id,
                email=DEMO_EMAIL,
                name="Demo Owner",
                hashed_password=get_password_hash(demo_pw),
                role=UserRole.OWNER,
                is_active=True,
                is_verified=True,
            )
            db.add(user)
            db.commit()
            created = True
            print(f"✓ Demo user created: {DEMO_EMAIL}")
        else:
            print(f"✓ Demo user already exists: {DEMO_EMAIL}")

        print()
        print("=" * 50)
        print(f"  Email:    {DEMO_EMAIL}")
        if created:
            if pw_generated:
                print(f"  Password: {demo_pw}  (one-time generated, save now)")
            else:
                print("  Password: (set from DEMO_PASSWORD environment variable)")
        else:
            print("  Password: (unchanged — user already existed)")
        print("  URL:      http://localhost:3000")
        print("=" * 50)

    finally:
        db.close()


if __name__ == "__main__":
    run()
