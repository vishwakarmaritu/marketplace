# BAZAAR — Multi-Vendor Marketplace

[![CI](https://github.com/vishwakarmaritu/marketplace/actions/workflows/ci.yml/badge.svg)](https://github.com/vishwakarmaritu/marketplace/actions/workflows/ci.yml)

A full-stack, 4-role multi-vendor marketplace engineered with **Next.js 16 (App Router + Tailwind CSS v4)**, **Go 1.26 (Fiber v2 + GORM)**, and **PostgreSQL 16**. Features deterministic `FOR UPDATE` inventory locking, `Idempotency-Key` checkout replays, embedded SQL migrations with `CHECK` constraints and GIN full-text search, strict seller PII redaction, live-DB RBAC revocation, real-time WebSocket notifications, and an intent-gated GenAI assistant with deterministic local fallback.

> See [docs/architecture.md](docs/architecture.md) for the ER diagram, concurrency invariants, and scaling trade-offs.

---

## Architecture Overview

```mermaid
flowchart LR
    Browser["Browser (Buyer / Seller / Ops / Admin)"]
    Next["Next.js 16 App Router\n(/api/* HTTP proxy)"]
    API["Go Fiber v2 API\n(slog, helmet, rate limit, graceful SIGTERM)"]
    WS["WebSocket Hub\n(/api/ws/notifications)"]
    PG[("PostgreSQL 16\n(SQL migrations, GIN FTS, NUMERIC(10,2))")]
    LLM["Gemini / OpenAI-compatible API\n(local DB fallback)"]

    Browser -->|"HttpOnly JWT cookie"| Next
    Next -->|"/api/*"| API
    Browser -->|"WS upgrade"| WS
    API --- WS
    API -->|"FOR UPDATE txns"| PG
    API -->|"Intent-gated, <untrusted_data>"| LLM
```

- **Frontend (`frontend/`):** Next.js 16 proxies `/api/:path*` to `BACKEND_ORIGIN` via [frontend/next.config.ts](frontend/next.config.ts) so cookies stay same-origin. WebSocket upgrades connect directly via `NEXT_PUBLIC_WS_ORIGIN` (defaults to `ws://localhost:8080` in local dev) with automatic 30s HTTP polling fallback.
- **Backend (`backend/`):** Go Fiber v2 API with structured `slog` logging, `recover`/`logger`/`helmet`/CORS middleware, sliding-window rate limiting, graceful `SIGTERM` connection draining, bounded PostgreSQL pooling, `/api/health` (liveness) + `/api/readyz` (DB ping readiness), and embedded SQL migrations (`backend/internal/database/migrations/`).
- **Database (`PostgreSQL 16`):** 17 core models with `NUMERIC(10,2)` money columns, partial unique indexes (active alerts, active disputes, checkout idempotency keys), `CHECK` constraints, and a GIN `to_tsvector` full-text search index paired with `websearch_to_tsquery` + `ILIKE` SKU/prefix matching.

---

## Key Features by Role

- **Auth & RBAC:** bcrypt passwords (<=72-byte validation + constant-time unknown-email check), HS256 JWTs in `HttpOnly; SameSite=Lax` cookies (`Authorization: Bearer` supported for API clients), live-DB role/active/`token_version` revocation, and rate-limited auth endpoints. Public signup supports `buyer` and `seller`; `admin` and `operations` accounts are provisioned via CLI.
- **Buyer Storefront (`/`, `/product/[id]`, `/cart`, `/wishlist`, `/orders`, `/account`):** Debounced catalog filtering + GIN full-text search, product recommendations, shareable wishlists, verified-purchase reviews (`Delivered` orders only) with AI review highlights, cart CRUD with coupon revalidation, idempotent sandbox checkout (`card`, `upi`, `wallet`), order tracking timeline (`Placed → Packed → Shipped → Delivered`), cancellations, post-delivery refund requests, and disputes.
- **Seller Dashboard (`/dashboard`):** URL-synced tabs (`analytics`, `alerts`, `inventory`, `coupons`, `orders`, `disputes`), net/gross revenue accounting for discounts and partial refunds, `7d`/`30d`/`90d`/custom date trends + formula-safe CSV export, per-product low-stock alerts with one-click restocking, collapsible Product & Coupon editors with AI description drafting and live image previews, and strict PII-redacted seller order/dispute views.
- **Operations Console (`/ops`):** FIFO oldest-first fulfillment queue, bulk `Mark Packed`, tracking numbers & notes, queue backlog KPIs, pre-shipment cancellation with reason capture, and inventory watch links.
- **Admin Console (`/admin`):** Platform analytics (`7d`/`30d`/`90d`/custom, coupon impact, seller leaderboard), user lifecycle management (role change, deactivate/reactivate, ban/soft-delete with live WS disconnect and confirmation modals), catalog & platform coupon CRUD, refund review/processing (partial-refund whole-order restock guard), and dispute resolution with one-click linked refund creation.
- **Real-Time Notifications & GenAI Assistant:** Persistent notification bell via `GET /api/ws/notifications` (+ polling fallback), plus role-aware AI assistant (`POST /api/ai/chat`), structured-JSON review summarization (`GET /api/products/:id/reviews/summary`), and description drafting (`POST /api/ai/generate-description`) supporting Gemini or OpenAI-compatible APIs with deterministic DB-grounded fallback.

---

## Live Demo & Screenshots

*(Add your deployed URL and captures here once hosted — see [Deployment Guide](#deployment-guide) below.)*

| View | Capture |
| --- | --- |
| Live Demo | `https://<your-deployed-url>` |
| Storefront & Product Detail | `docs/screenshots/storefront.png` |
| Cart Checkout → WS Notification | `docs/screenshots/checkout-flow.gif` |
| Seller Dashboard (Analytics & Alerts) | `docs/screenshots/seller-dashboard.png` |
| Admin Console (Refunds & Disputes) | `docs/screenshots/admin-console.png` |

---

## Quickstart (Local Dev)

### 1. Configure Backend
```powershell
cd backend
Copy-Item .env.example .env
```
Edit `backend/.env` with your PostgreSQL `DATABASE_URL` and a 32+ character random `JWT_SECRET` (generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Optionally add `GEMINI_API_KEY` or `OPENAI_API_KEY`.

### 2. Start the Go API
```powershell
cd backend
go run ./cmd/api
```
Auto-migrates schemas, applies embedded SQL migrations, and listens on `http://localhost:8080`.

### 3. Provision Admin, Operations & Demo Data
```powershell
cd backend
$env:SEED_PASSWORD="ChangeMeStrong123!"
go run ./cmd/seed -role admin -name "Site Admin" -email "admin@example.com"
go run ./cmd/seed -role operations -name "Ops Lead" -email "ops@example.com"
# Optional: seed 2 sellers, 1 buyer, 8 sample products, and 2 coupons
go run ./cmd/seed-demo
Remove-Item Env:SEED_PASSWORD
```

### 4. Start the Next.js Frontend
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`.

### Docker Compose Alternative
```powershell
$env:JWT_SECRET="replace-with-a-strong-random-secret-at-least-32-chars"
docker compose up --build
```
Seed privileged accounts inside the running backend container:
```powershell
docker compose exec -e SEED_PASSWORD="ChangeMeStrong123!" backend /app/seed -role admin -name "Site Admin" -email "admin@example.com"
docker compose exec -e SEED_PASSWORD="ChangeMeStrong123!" backend /app/seed -role operations -name "Ops Lead" -email "ops@example.com"
docker compose exec backend /app/seed-demo
```

---

## Sandbox Checkout & Test Coupons

| Method | Approves | Declines (`402`) |
| --- | --- | --- |
| `card` | `1234-mock` | `0000-fail` (or any other value) |
| `upi` | `mock@upi` | `fail@upi` (or any other value) |
| `wallet` | `mock-wallet` | `fail-wallet` (or any other value) |

`POST /api/orders/checkout` supports the `Idempotency-Key` header (the cart UI sends a UUID per checkout attempt and regenerates it when cart, address, coupon, or payment details change).

Demo coupons seeded by `cmd/seed-demo`:
- `NORTH20` — `20%` off **Studio North's** items only (min `$25`, usage limit `25`)
- `WELCOME10` — `10%` off the entire cart (platform-wide)

---

## API Overview

| Group | Endpoints | Roles |
| --- | --- | --- |
| Health & Readiness | `GET /api/health`, `GET /api/readyz` | Public |
| GenAI | `GET /api/ai/status`, `POST /api/ai/chat`, `POST /api/ai/generate-description` | Public / Optional Auth (`generate-description`: `seller`, `admin`) |
| Auth & Account | `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET/PATCH /api/auth/me`, `POST /api/auth/change-password`, `GET/POST/PATCH/DELETE /api/addresses(/:id)` | Public (`me`, `change-password`, `addresses`: Auth) |
| Catalog & Recs | `GET /api/products`, `GET /api/products/categories`, `GET /api/products/:id`, `GET /api/recommendations`, `GET /api/products/:id/recommendations`, `GET /api/products/:id/reviews`, `GET /api/products/:id/reviews/summary` | Public / Optional Auth |
| Wishlist | `GET/POST /api/wishlist`, `POST/DELETE /api/wishlist/share`, `GET /api/wishlist/shared/:token`, `DELETE /api/wishlist/:productId`, `POST /api/wishlist/:productId/move-to-cart` | `buyer` (`shared/:token`: Public) |
| Seller Inventory & Alerts | `GET /api/seller/products`, `GET /api/seller/alerts`, `PATCH /api/seller/alerts/:id/read`, `POST /api/seller/alerts/read-all`, `POST /api/products`, `PUT /api/products/:id`, `DELETE /api/products/:id` | `seller`, `admin` |
| Coupons | `GET /api/coupons/available`, `GET/POST /api/coupons`, `PATCH/DELETE /api/coupons/:id`, `POST /api/coupons/validate` | Public (`available`), `seller`/`admin` (`validate`: `buyer`) |
| Cart | `GET/POST/DELETE /api/cart`, `PATCH/DELETE /api/cart/items/:id` | `buyer` |
| Orders & Refunds | `GET /api/orders`, `POST /api/orders/checkout` (`Idempotency-Key`), `GET /api/orders/track/:id`, `POST /api/orders/:id/claim`, `PATCH /api/orders/:id/status`, `POST /api/orders/:id/cancel`, `POST /api/orders/:id/refund`, `GET /api/refunds` | Role-scoped (`claim`: ops/admin; `refunds`: buyer/seller/ops/admin) |
| Reviews | `POST /api/products/:id/reviews`, `PUT/DELETE /api/products/:id/reviews/:reviewId`, `POST /api/products/:id/reviews/:reviewId/reply`, `POST /api/products/:id/reviews/:reviewId/helpful` | `buyer` (delete/reply: +`admin`/`seller`; helpful: Auth) |
| Disputes | `POST /api/orders/:id/dispute`, `GET /api/disputes`, `POST /api/disputes/:id/seller-response` | `buyer` (`GET`: buyer/seller; `seller-response`: `seller`) |
| Notifications | `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`, `GET /api/ws/notifications` | Auth |
| Admin | `GET/PATCH/DELETE /api/admin/users(/:id)`, `GET/PATCH /api/admin/disputes(/:id)`, `PATCH /api/admin/refunds/:id` | `admin` |
| Analytics | `GET /api/analytics/?range=7d\|30d\|90d`, `GET /api/analytics/seller?range=7d\|30d\|90d`, `GET /api/analytics/export` | `admin`/`operations` (`seller`, `export`: +`seller`) |

---

## Testing, CI & Load Benchmarking

GitHub Actions (`.github/workflows/ci.yml`) runs on every push/PR to `main`:
- **Backend:** `go vet`, `go test -race ./...`, PostgreSQL 16 integration & concurrency tests (`go test -tags=integration -race ./internal/handlers/...`), and `go build ./...`
- **Frontend:** `npm ci`, `npx tsc --noEmit --incremental false`, `npm run lint`, and `npm run build`
- **Docker:** Builds both `backend/Dockerfile` and `frontend/Dockerfile`

Run locally:
```powershell
# Backend unit & AI eval tests
cd backend
go vet ./...
go test -race ./...
go build ./...

# Backend PostgreSQL concurrency & migration tests
$env:TEST_DATABASE_URL="postgres://postgres:postgres@127.0.0.1:5432/marketplace_test?sslmode=disable"
go test -tags=integration -race -v ./internal/handlers/...

# Frontend checks
cd ../frontend
npx tsc --noEmit --incremental false
npm run lint
npm run build

# Optional k6 load test against a running API
cd ..
k6 run -e BASE_URL=http://localhost:8080 scripts/k6-catalog-and-checkout.js
```

---

## Deployment Guide

1. **Database:** Create a PostgreSQL 16 database on Neon (copy the pooled/SSL DSN as `DATABASE_URL`).
2. **Backend (Render / Fly.io / Railway):** Build `backend/Dockerfile` and set `DATABASE_URL`, `JWT_SECRET` (32+ random chars), `APP_ENV=production`, `COOKIE_SECURE=true`, `FRONTEND_ORIGIN=https://<frontend-domain>`, and optional `TRUSTED_PROXY_HEADER=X-Forwarded-For` + `TRUSTED_PROXIES`. Verify `GET /api/readyz` returns `{"status":"ready","database":"up"}`.
3. **Frontend (Vercel / Render):** Deploy `frontend/` with `BACKEND_ORIGIN=https://<backend-domain>` and `NEXT_PUBLIC_WS_ORIGIN=wss://<backend-domain>`.
4. **Seed Demo Accounts:** Run `/app/seed` and `/app/seed-demo` once against production/staging DB if showcasing publicly.

---

## License

See [LICENSE](LICENSE).
