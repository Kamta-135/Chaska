"""CLI: `python -m app.seed [--reset]` – load the demo dataset (22 restaurants, 166 dishes, 15 customers, ~600 orders…).

Only for development / demo databases. Refuses to run when DEMO_MODE is off unless --force is passed.
"""
from __future__ import annotations

import argparse
import sys

from sqlalchemy import func, select

from app import models  # noqa: F401
from app.core.config import settings
from app.db.base import Base, SessionLocal, engine
from app.models import Restaurant
from app.seed.run import DEMO_PASSWORD, seed
from app.services import accounts, engagement


def main() -> int:
    ap = argparse.ArgumentParser(description="Load Chaska demo data")
    ap.add_argument("--reset", action="store_true", help="drop ALL tables first (destroys data!)")
    ap.add_argument("--force", action="store_true", help="allow running when DEMO_MODE=false")
    args = ap.parse_args()
    if not settings.demo_mode and not args.force:
        print("DEMO_MODE is off – refusing to load demo credentials. Pass --force if you really mean it.", file=sys.stderr)
        return 2
    if args.reset:
        Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        accounts.ensure_roles(db)
        engagement.ensure_challenges(db)
        db.commit()
        if (db.scalar(select(func.count()).select_from(Restaurant)) or 0) > 0:
            print("Database already has restaurants – nothing to do (use --reset to start over).")
            return 0
        seed(db)
    print(f"Seed complete. Demo logins use the password {DEMO_PASSWORD!r}, e.g. customer@chaska.demo / restaurant@chaska.demo / delivery@chaska.demo / admin@chaska.demo")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
