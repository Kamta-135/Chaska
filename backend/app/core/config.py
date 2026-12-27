"""Central configuration. Every secret comes from environment variables – never from code."""
from __future__ import annotations

from functools import lru_cache
from typing import List

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- Runtime -----------------------------------------------------------
    app_name: str = "Chaska API"
    env: str = "development"  # development | production | test
    demo_mode: bool = True  # DEMO_MODE=true -> seeded data, mock payments, simulated tracking
    seed_on_start: bool = True  # only honoured when demo_mode is true and DB is empty
    auto_create_tables: bool = True  # create_all on start (use database/schema.sql for managed Postgres)
    api_prefix: str = "/api/v1"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    public_app_url: str = "http://localhost:3000"

    # --- Database ----------------------------------------------------------
    database_url: str = "sqlite:///./chaska.db"

    # --- Auth --------------------------------------------------------------
    auth_provider: str = "local"  # local | supabase
    jwt_secret: str = "dev-only-change-me-please-use-a-long-random-string"
    jwt_algorithm: str = "HS256"
    jwt_expires_minutes: int = 60 * 12
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""  # server only – never sent to the browser
    supabase_jwt_secret: str = ""  # legacy HS256 projects; otherwise JWKS is used
    otp_demo_code: str = "123456"

    # --- AI ----------------------------------------------------------------
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.0-flash"

    # --- Payments ----------------------------------------------------------
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""

    # --- Maps --------------------------------------------------------------
    maps_provider: str = "demo"  # demo | google | mapbox
    google_maps_api_key: str = ""  # server-side key (geocoding/directions)
    mapbox_token: str = ""

    # --- Storage -----------------------------------------------------------
    storage_provider: str = "local"  # local | supabase
    storage_dir: str = "./storage"
    supabase_public_bucket: str = "chaska-public"
    supabase_private_bucket: str = "chaska-private"
    max_upload_mb: int = 5

    # --- Notifications (all optional) ---------------------------------------
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    email_from: str = "Chaska <no-reply@chaska.example>"
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_from_number: str = ""
    whatsapp_from_number: str = ""
    fcm_server_key: str = ""

    # --- Rate limiting -----------------------------------------------------
    rate_limit_enabled: bool = True
    rate_limit_per_minute: int = 240
    rate_limit_auth_per_minute: int = 20
    rate_limit_ai_per_minute: int = 30
    redis_url: str = ""  # reserved: swap the in-memory limiter/pubsub for Redis

    # --- Business defaults (overridable through admin settings) --------------
    default_city: str = "Indore"
    default_lat: float = 22.7533
    default_lng: float = 75.8937

    @field_validator("database_url")
    @classmethod
    def _driver(cls, v: str) -> str:
        """Hosts (Render, Heroku, Supabase) hand out plain postgres:// or postgresql:// URLs; SQLAlchemy needs the psycopg 3 driver name."""
        v = v.strip()
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix):]
        return v

    @field_validator("cors_origins")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip()

    @property
    def cors_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def use_mock_payments(self) -> bool:
        return self.demo_mode or not (self.razorpay_key_id and self.razorpay_key_secret)

    @property
    def is_prod(self) -> bool:
        return self.env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
