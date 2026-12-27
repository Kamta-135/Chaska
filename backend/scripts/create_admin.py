"""Create (or promote) an admin account on any database – use this on a fresh production install.

    python scripts/create_admin.py --email you@company.com --name "Your Name"          # prompts for the password
    ADMIN_PASSWORD='…' python scripts/create_admin.py --email you@company.com --name "Your Name"

Reads DATABASE_URL etc. from the environment / .env exactly like the API does. Creates missing tables and roles first,
so it also works before the API has ever booted. Existing e-mail → the account is promoted to admin and its password kept.
"""
from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402

from app import models  # noqa: E402,F401
from app.core.config import settings  # noqa: E402
from app.db.base import Base, SessionLocal, engine  # noqa: E402
from app.models import Role, User  # noqa: E402
from app.services import accounts  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--email", required=True)
    ap.add_argument("--name", required=True, help="full name")
    ap.add_argument("--phone", default=None)
    args = ap.parse_args()

    password = os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Password (min 8 chars): ")
    if len(password) < 8:
        print("Password must be at least 8 characters.", file=sys.stderr)
        return 2

    if settings.auto_create_tables:
        Base.metadata.create_all(engine)
    with SessionLocal() as db:
        accounts.ensure_roles(db)
        db.commit()
        existing = db.scalar(select(User).where(User.email == args.email.strip().lower()))
        if existing:
            role = db.scalar(select(Role).where(Role.name == "admin"))
            existing.role_id = role.id
            existing.is_active = True
            db.commit()
            print(f"Promoted existing account {existing.email} to admin.")
            return 0
        u = accounts.create_user(db, email=args.email, password=password, full_name=args.name, role="admin", phone=args.phone, welcome_bonus=False)
        db.commit()
        print(f"Created admin {u.email}. Sign in at /login.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
