# Chaska — *Your Craving. Your Budget. Your Choice.*

A full-stack food-delivery platform with **four role-based portals** — Customer, Restaurant, Delivery partner and Admin — built on **Next.js + TypeScript + Tailwind** and **FastAPI + PostgreSQL**. It is an original product (own brand, palette, typography and UI), designed around one idea: *the customer's budget is a first-class input*, not an afterthought.

```
frontend/   Next.js 15 (App Router, React 19, TypeScript, Tailwind, Radix-based UI kit, TanStack Query, Framer Motion, Lucide)
backend/    FastAPI (REST + WebSocket), SQLAlchemy 2, PostgreSQL/SQLite, pytest suite
database/   schema.sql — generated PostgreSQL / Supabase schema (48 tables, Row Level Security enabled with no public policies)
```

---

## 1. Quick start (2 minutes, no accounts needed)

Prerequisites: **Python 3.11+**, **Node 20+**. Nothing else — the default config uses SQLite, mock payments, a rule-based AI engine and a built-in map model, all seeded with realistic Indore data.

```bash
# 1) API  → http://localhost:8000  (docs at /docs)
cd backend
python -m venv .venv && source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                     # optional – defaults already run the demo
uvicorn app.main:app --reload --port 8000                # first boot creates tables and seeds demo data

# 2) Web  → http://localhost:3000
cd ../frontend
npm install
cp .env.example .env.local                               # optional – defaults point at localhost:8000
npm run dev
```

Or with Docker (PostgreSQL + API + web): `cp .env.example .env && docker compose up --build`.

### Demo logins (`DEMO_MODE=true`) — password for all: `Demo@1234`

| Portal | Email | Lands on |
|---|---|---|
| Customer | `customer@chaska.demo` | `/home` |
| Restaurant owner (Bhawarkuan Biryani House) | `restaurant@chaska.demo` | `/restaurant/dashboard` |
| Restaurant manager / kitchen staff | `manager@chaska.demo` / `kitchen@chaska.demo` | role-limited dashboard |
| Delivery partner | `delivery@chaska.demo` (also `delivery2…7@`) | `/delivery` |
| Admin | `admin@chaska.demo` | `/admin` |

The login page also has one-click demo buttons. Phone-OTP login accepts `123456` in demo mode. Coupons to try: `WELCOME50`, `CHASKA20`, `FREEDEL`, `BUDGET30`, `WEEKEND15`, `BIRYANI100`, `PIZZA75`. Group-order invite codes: `PIZZA1`, `DEMO42`.

**Demo autopilot.** On any order page in demo mode there is a **"Move to next stage"** button that plays the restaurant *and* the delivery partner so you can watch the whole lifecycle (placed → accepted → preparing → ready → picked up → near you → delivered, with OTP) from one screen. Real actors use the exact same state machine through the Restaurant and Delivery portals.

---

## 2. What's in each portal

### Customer (`/home`, `/restaurants`, `/search`, `/cart`, `/checkout`, `/orders/[id]` …)
- **Smart natural-language search** — "spicy paneer under ₹300 for 2", "high protein breakfast", "veg dinner under ₹500" → parsed into diet, spice, budget, party size, meal time and cuisine; results are real dishes with real totals.
- **Budget Mode** — enter a budget and headcount; the meal planner returns combinations whose *total payable* (food + delivery + taxes − offers) fits, not just item prices.
- **Build-Your-Meal**, dish variants and add-ons, veg/non-veg marks, spice levels, prep time, ratings, favourites, recommendations, categories, offers hub.
- **Group orders** with a shareable link/code, per-person carts, a per-head budget, locking, and **split payments** (each person pays their own share).
- **Checkout** with addresses, tips, delivery instructions, server-validated coupons and offers, FoodCoins redemption, **UPI / card / netbanking / wallet / COD**, and payment-failure recovery.
- **Live tracking** — status timeline, map view, partner details, OTP, ETA that shows *why* it changed ("Kitchen is running 8 min late"), WebSocket updates with polling fallback, cancel/reorder/rate/refund-request.
- **Food Passport & FoodCoins** — cuisines explored, badges, challenges with rewards, a coin ledger with earn/burn rules controlled from the admin panel, referral code.
- Reviews with separate food, packaging, restaurant and delivery ratings (restaurants can reply publicly; admins moderate), notifications centre, support tickets, help/FAQ, saved payment methods, addresses, profile and settings, dark/light mode, PWA install + offline page.
- **AI assistant** (Gemini when a key is configured; deterministic rule engine otherwise) with voice input. It always shows real menu data and carries the safety line: *"Always verify ingredients with the restaurant."* It never claims a dish is allergy-safe and gives no medical advice.

### Restaurant (`/restaurant/dashboard/*`)
Live order board (new-order sound, accept/reject/delay with reason, prep-time control, status progression), menu manager (sections, dishes, photos, variants, add-ons, availability, stock/inventory), offers and coupons, analytics (revenue, top dishes, peak hours, CSV export), reviews with public replies, customers, staff accounts with roles (owner / manager / kitchen), opening hours & delivery settings, KYC profile with private document upload, support and notifications. Kitchen staff only see the pages the API lets them use.

### Delivery partner (`/delivery/*`)
Go online/offline, timed request offers with earnings preview, active-delivery flow (arrived → picked up → arrived → OTP → delivered), live location sharing (opt-in), history, earnings (base, tips, peak bonus, incentives), wallet + payout requests with minimum and no-overdraw rules, SOS and issue reporting, profile and vehicle/bank/UPI details (masked in the API), help and notifications.

### Admin (`/admin/*`)
Dashboard with live counters and a "needs attention" queue · orders (force-status with mandatory note, assign partner, refund) · restaurant and partner **approval workflows** with private KYC document review and audit-logged sensitive-field reveal · users (deactivate, FoodCoins adjustments) · payments · **refund workflow** (approve to source or wallet, decline with reason, mark completed) · partner payouts · coupons and offers (platform- or restaurant-funded) · review moderation · support tickets and disputes · analytics with custom date ranges · FoodCoins rules and challenges · broadcast announcements · audit log · **platform settings** (fees, taxes, commission, FoodCoins, delivery pay, maintenance mode, support contacts — every change is audited and takes effect immediately).

---

## 3. Architecture

```
Browser (Next.js)  ──REST/WS──▶  FastAPI  ──SQLAlchemy──▶  PostgreSQL (SQLite for local)
       │                            │
       │                            ├─ services/pricing      single source of truth for every rupee (quote == charge)
       │                            ├─ services/orders       order state machine + side effects
       │                            ├─ services/dispatch     nearest-free-partner offers with timeouts
       │                            ├─ services/payments     Razorpay adapter + mock adapter, webhooks, refunds
       │                            ├─ services/ai, nlp, meal_planner, search, recommendations
       │                            ├─ services/maps         demo | google | mapbox behind one interface
       │                            ├─ services/storage      local | Supabase Storage (public + private buckets)
       │                            └─ services/notifications  in-app always; email/SMS/WhatsApp/push when configured
       └─ token in localStorage; strict CSP; no secret ever ships to the browser
```

**Money.** Every amount is a `Decimal`. `pricing.quote()` computes items, offers, coupon, delivery fee (distance slabs, surge, free-delivery threshold), platform fee, GST, tip and FoodCoins in one place; the cart preview, checkout, invoice and refund maths all reuse it, so what the customer sees is what is charged. Coupons and offers are validated on the server against min order, caps, dates, per-user and total limits, first-order rules and restaurant scope.

**Order lifecycle** (enforced server-side; illegal jumps return `409`):
`pending_payment → placed → accepted → preparing → ready → picked_up → near_you → delivered`, plus `cancelled` / `rejected`. Customers can cancel until the kitchen starts preparing; the restaurant can cancel while preparing; once the food is ready or on its way only an admin can cancel. Delivery hand-over needs a 4-digit OTP (5 attempts).

**Realtime.** A permission-checked WebSocket hub (`/api/v1/ws`) fans out order, partner and notification events; the UI falls back to polling if the socket drops.

**Auth & roles.** Email/password (bcrypt) with signed, expiring JWTs, or Supabase Auth (`AUTH_PROVIDER=supabase`) with JWKS verification. Roles: customer, restaurant (+ staff roles), delivery, admin. Every router depends on a role guard; object-level ownership is checked on every read/write.

**Security highlights** — rate limits (stricter on auth/AI), strict security headers and CSP, CORS allow-list, upload validation by *content* (magic bytes) not extension, KYC documents in a **private** bucket served only to admins, sensitive numbers masked in every API response, HMAC-verified idempotent payment webhooks, SQL through the ORM only, output escaping in the UI, an append-only admin audit log, and a production guard that refuses to boot with the default JWT secret.

---

## 4. Configuration

Backend variables are documented line by line in [`backend/.env.example`](backend/.env.example); frontend ones in [`frontend/.env.example`](frontend/.env.example); [`.env.example`](.env.example) feeds `docker-compose.yml`. Only `NEXT_PUBLIC_*` values reach the browser; everything secret (Razorpay secret, Supabase service-role key, Gemini key, JWT secret) lives on the API only.

| Concern | Default (works offline) | Real integration |
|---|---|---|
| Database | SQLite file | `DATABASE_URL=postgresql+psycopg://…` (plain `postgres://` / `postgresql://` URLs are normalised) |
| Auth | local email + password | `AUTH_PROVIDER=supabase` + `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| Storage | `./storage` via API | `STORAGE_PROVIDER=supabase` + a **public** and a **private** bucket |
| Payments | mock gateway (`DEMO_MODE` or no keys) | `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET`, webhook → `POST /api/v1/webhooks/razorpay` |
| AI | rule engine | `GEMINI_API_KEY` |
| Maps | built-in distance model | `MAPS_PROVIDER=google|mapbox` + key |
| Notifications | in-app | SMTP, Twilio SMS/WhatsApp, FCM |

`DEMO_MODE=true` seeds **22 restaurants, ~130 dishes, customers, riders, orders in every state, reviews, offers, coupons, tickets, refunds and challenges** — only when the database is empty. It also enables mock payments and the tracking autopilot. **Turn it off for production.**

---

## 5. Deploying

### Database (Supabase or any PostgreSQL 14+)
1. Create the project. Either let the API create tables on first boot (`AUTO_CREATE_TABLES=true`) or run `psql "$DATABASE_URL" -f database/schema.sql` (or paste it in the Supabase SQL editor) and set `AUTO_CREATE_TABLES=false`.
2. Storage: create buckets `chaska-public` (public) and `chaska-private` (**private**).
3. Use the *direct* or *session-pooler* connection string for `DATABASE_URL`.

### API — Render / Railway / Fly / AWS
- **Render:** `render.yaml` is a ready Blueprint (Postgres + API + web). Set `CORS_ORIGINS`, `PUBLIC_APP_URL`, and the integration keys in the dashboard.
- **Railway / Fly / ECS / any container host:** build `backend/Dockerfile` (Gunicorn + Uvicorn worker, non-root user, health check at `/health`), set the env vars, expose `$PORT`.
- Keep `WEB_CONCURRENCY=1` until the in-memory WebSocket hub and rate limiter are replaced (see *Known limitations*).

### Web — Vercel
Import the repo, set **Root Directory = `frontend`**, and add:

```
NEXT_PUBLIC_API_URL   = https://<your-api>/api/v1
API_INTERNAL_URL      = https://<your-api>/api/v1
NEXT_PUBLIC_SITE_URL  = https://<your-domain>
```

Then add that Vercel URL to the API's `CORS_ORIGINS`. The CSP is derived from `NEXT_PUBLIC_API_URL`, so REST, WebSocket and Razorpay Checkout work without further changes.

### Go-live checklist
`ENV=production` · `DEMO_MODE=false` · strong `JWT_SECRET` · real Razorpay keys + webhook secret · private KYC bucket · `CORS_ORIGINS` limited to your web origin · start from an empty database (no demo accounts) · create your first admin (below).

**Creating the first admin on an empty production database** (also promotes an existing e-mail to admin):

```bash
cd backend
ADMIN_PASSWORD='<strong-password>' python scripts/create_admin.py --email you@company.com --name "Your Name"
```

---

## 6. Testing & quality

```bash
# Backend — 96 tests: pricing, coupons, order state machine, payments/webhooks, dispatch, refunds, group orders,
# FoodCoins, AI safety, uploads/privacy, RBAC, settings, WebSocket permissions …
cd backend && pip install -r requirements-dev.txt && pytest -q
TEST_DATABASE_URL=postgresql+psycopg://… pytest -q          # the same suite on PostgreSQL (empty, disposable DB)

# Frontend
cd frontend
npm run typecheck && npm run lint && npm run build

# Browser tests (Playwright) — API on :8000 and web on :3000 with DEMO_MODE seed data
npx playwright install chromium
npm run e2e:smoke     # visits ~64 routes across all four portals at desktop AND mobile width; fails on console errors,
                      # failed API calls, error screens or horizontal overflow
npm run e2e:flows     # real journeys: admin approves restaurant / refund, replies to a ticket, changes settings,
                      # toggles maintenance; restaurant accepts an order; rider accepts a delivery; customer sees maintenance banner
```

`npm run e2e` runs both. Screenshots land in `frontend/e2e/screens/`.

---

## 7. Project layout

```
backend/app/
  core/        config, security, errors, rate limiting, realtime hub
  db/          engine/session, base model helpers (UUID, JSON, timestamps)
  models/      48 tables (users, restaurants, menu, orders, payments, refunds, groups, FoodCoins, support, audit …)
  routers/     public, auth, cart, orders, me, groups, restaurant_portal, restaurant_menu, delivery_portal, admin, uploads, webhooks, ws
  services/    business logic (see the diagram above)
  seed/        deterministic demo data
frontend/src/
  app/(marketing)   landing page          app/(auth)   login / signup
  app/(customer)    customer app          app/restaurant/dashboard   restaurant portal
  app/delivery      delivery portal       app/admin    admin panel
  components/       ui kit, common (charts, states, dialogs), per-portal components
  lib/              API client, auth, realtime, hooks, formatting
```

---

## 8. Known limitations (please read before production)

- **Imagery is generated illustration** (a plated emoji with a layered gradient, plate and steam art), not photography. This is by design, not a placeholder: real apps get their photos from restaurants uploading their own, not baked-in stock art, and `FoodArt` already does that — the moment a restaurant uploads a real photo through the portal (`Restaurant → Menu/Profile → photo upload`, public bucket), it renders instantly in place of the illustration everywhere that dish or restaurant appears. The seed data ships without licensed food photos, so it displays the illustration until an owner adds their own.
- **Live integrations are implemented but were not exercised against real accounts** in this build: Razorpay Checkout + webhooks, Supabase Auth/Storage, Gemini, Google Maps/Mapbox, SMTP/Twilio/FCM. Adapters, signature verification and the mock counterparts are covered by tests; run a sandbox pass with your own keys before launch.
- **Single-instance realtime and rate limiting.** The WebSocket hub and rate limiter are in-memory (`REDIS_URL` is reserved for swapping them). Run one API worker per deployment, or add Redis before scaling out.
- **No Alembic migrations yet.** Tables are created from the models (`AUTO_CREATE_TABLES`) or from `database/schema.sql`; add Alembic before you need to evolve a live database.
- **Auth token lives in `localStorage`** (simple, works across the Vercel↔Render split). For a stricter posture move to httpOnly cookies on a shared parent domain.
- Platform net-revenue in the admin analytics is a simplified accounting view (commission + platform and delivery fees − partner pay − discounts); it is not a ledger.
- Seeded restaurant opening hours are real, so at night some kitchens appear closed; the test-suite forces them to 24h. The delivery live-location toggle is off by default in demo mode.
- `Dockerfile`s, `docker-compose.yml` and `render.yaml` are provided but were not built in the authoring sandbox (no Docker daemon); the API was verified under Gunicorn + PostgreSQL 16 in `ENV=production`.

---

## 9. Licence & attribution

Original work. Brand name, logo, palette, copy and layouts are unique to Chaska; no third-party company's branding or assets are used. Fonts (Fraunces, Plus Jakarta Sans) are SIL OFL via `@fontsource`; icons are Lucide (ISC).
