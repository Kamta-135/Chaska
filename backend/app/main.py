"""Chaska API entrypoint."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.errors import register_error_handlers
from app.core.ratelimit import RateLimitMiddleware
from app.core.realtime import hub
from app.db.base import Base, SessionLocal, engine

log = logging.getLogger("chaska")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

DEFAULT_SECRET_PREFIX = "dev-only-change-me"


def bootstrap() -> None:
    """Create tables (if enabled), reference data and – in demo mode with an empty DB – the seed dataset."""
    from app import models  # noqa: F401  (registers all tables)
    from app.models import Restaurant
    from app.services import accounts, engagement

    if settings.auto_create_tables:
        Base.metadata.create_all(engine)
    with SessionLocal() as db:
        accounts.ensure_roles(db)
        engagement.ensure_challenges(db)
        db.commit()
        empty = (db.scalar(select(func.count()).select_from(Restaurant)) or 0) == 0
    if settings.demo_mode and settings.seed_on_start and empty:
        from app.seed.run import seed

        log.info("Empty database in DEMO_MODE – loading seed data…")
        with SessionLocal() as db:
            seed(db)
        log.info("Seed data loaded.")


async def _housekeeping() -> None:
    """Expire stale delivery offers and re-dispatch waiting orders."""
    from app.services import dispatch

    def tick() -> None:
        with SessionLocal() as db:
            dispatch.dispatch_pending(db)
            db.commit()

    while True:
        await asyncio.sleep(30)
        try:
            await run_in_threadpool(tick)
        except Exception:  # pragma: no cover
            log.exception("housekeeping failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.is_prod and settings.jwt_secret.startswith(DEFAULT_SECRET_PREFIX) and settings.auth_provider == "local":
        raise RuntimeError("Refusing to start in production with the default JWT_SECRET. Set a long random value.")
    if settings.is_prod and settings.demo_mode:
        log.warning("DEMO_MODE is enabled in production – mock payments and seeded credentials are active. Disable it before going live.")
    hub.bind_loop(asyncio.get_running_loop())
    await run_in_threadpool(bootstrap)
    task = asyncio.create_task(_housekeeping())
    try:
        yield
    finally:
        task.cancel()


def create_app() -> FastAPI:
    from app.routers import admin, auth, cart, delivery_portal, groups, me, orders, public, restaurant_menu, restaurant_portal, uploads, webhooks, ws
    from app.services.storage import LocalStorage

    app = FastAPI(
        title=settings.app_name,
        version="1.0.0",
        description="Chaska — Your Craving. Your Budget. Your Choice. REST + WebSocket API for the customer, restaurant, delivery and admin portals.",
        lifespan=lifespan,
        docs_url=None if settings.is_prod else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_prod else "/openapi.json",
    )
    register_error_handlers(app)
    app.add_middleware(RateLimitMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Requested-With"],
        expose_headers=["Retry-After"],
        max_age=600,
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        resp = await call_next(request)
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        if request.url.path.startswith("/api/") and "Cache-Control" not in resp.headers:
            resp.headers["Cache-Control"] = "no-store"
        return resp

    for r in (public.router, auth.router, cart.router, orders.router, me.router, groups.router, restaurant_portal.router, restaurant_menu.router, delivery_portal.router, admin.router, uploads.router, webhooks.router, ws.router):
        app.include_router(r, prefix=settings.api_prefix)

    @app.get("/health", include_in_schema=False)
    def root_health():
        return {"status": "ok", "service": "chaska-api", "demo_mode": settings.demo_mode}

    if settings.storage_provider == "local" or not (settings.supabase_url and settings.supabase_service_role_key):
        store = LocalStorage(settings.storage_dir)  # only ever serves the *public* folder – private documents are never mounted
        app.mount("/media", StaticFiles(directory=str(store.root / "public")), name="media")
    return app


app = create_app()
