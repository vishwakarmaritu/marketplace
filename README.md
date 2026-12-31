# BAZAAR

**Multi-Vendor E-Commerce & Fulfillment Platform**

[![CI](https://github.com/vishwakarmaritu/marketplace/actions/workflows/ci.yml/badge.svg)](https://github.com/vishwakarmaritu/marketplace/actions/workflows/ci.yml)
[![Go](https://img.shields.io/badge/Go-1.26-00ADD8?logo=go&logoColor=white)](backend/go.mod)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white)](frontend/package.json)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](docker-compose.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

BAZAAR is a full-stack, 4-role multi-vendor marketplace engineered with **Next.js 16**, **Go (Fiber v2 + GORM)**, and **PostgreSQL 16**. It models the complete commerce lifecycle—from discovery, idempotent checkout, and real-time order updates to vendor analytics, FIFO fulfillment operations, refunds, and dispute resolution.

Designed around real production invariants: deterministic `FOR UPDATE` inventory locking, `Idempotency-Key` checkout replays, exact `NUMERIC(10,2)` money storage with SQL `CHECK` constraints, GIN full-text search, live-DB RBAC revocation, strict seller PII redaction, and an intent-gated GenAI assistant with deterministic local fallback.

> Deep-dive ER diagram, concurrency invariants, and scaling trade-offs: [docs/architecture.md](docs/architecture.md)

---

## Contents

- [System Architecture](#system-architecture)
- [Product Capabilities](#product-capabilities)
- [Engineering & Security Highlights](#engineering--security-highlights)
- [Tech Stack](#tech-stack)
- [Repository Layout](#repository-layout)
- [Getting Started](#getting-started)
  - [Docker Compose (Recommended)](#docker-compose-recommended)
  - [Local Development](#local-development)
- [Configuration](#configuration)
- [Testing Checkout & Roles Locally](#testing-checkout--roles-locally)
- [API Reference](#api-reference)
- [Verification, CI & Load Testing](#verification-ci--load-testing)
- [Design Trade-Offs & Scaling Path](#design-trade-offs--scaling-path)
- [License](#license)

---

## System Architecture

```mermaid
flowchart LR
    Browser["Browser\n(Buyer / Seller / Ops / Admin)"]
    Next["Next.js 16 App Router\n(/api/* HTTP rewrite proxy)"]
    API["Go Fiber v2 API\n(slog, helmet, rate limit, graceful shutdown)"]
    WS["WebSocket Hub\n(/api/ws/notifications)"]
    PG[("PostgreSQL 16\n(SQL migrations, GIN FTS, NUMERIC(10,2))")]
    LLM["Gemini / OpenAI-compatible API\n(optional; local DB fallback)"]

    Browser -->|"HttpOnly JWT cookie"| Next
    Next -->|"/api/*"| API
    Browser -->|"WS upgrade"| WS
    API --- WS
    API -->|"FOR UPDATE txns"| PG
    API -->|"Intent-gated, <untrusted_data>"| LLM
```

- **Web Client (`frontend/`):** Next.js 16 App Router frontend that rewrites `/api/:path*` to `BACKEND_ORIGIN` ([frontend/next.config.ts](frontend/next.config.ts)) so authentication cookies remain same-origin. Real-time notifications connect directly to `/api/ws/notifications` (via `NEXT_PUBLIC_WS_ORIGIN`, auto-targeting port `8080` in local dev) and gracefully fall back to HTTP polling.
- **API Server (`backend/`):** Go Fiber v2 service with structured `slog` logging (text in development, JSON in production), `recover`, `logger`, `helmet`, CORS, sliding-window rate limiting, graceful `SIGTERM`/`SIGINT` connection draining (10s deadline), bounded PostgreSQL pooling (`MaxOpenConns=25`, `MaxIdleConns=10`, `ConnMaxLifetime=30m`, `ConnMaxIdleTime=5m`), liveness (`GET /api/health`) and readiness (`GET /api/readyz`) probes, and embedded SQL migrations.
- **Data Layer (`PostgreSQL 16`):** 17 core GORM models (`User`, `Product`, `Coupon`, `Cart`, `CartItem`, `Order`, `OrderItem`, `Payment`, `OrderStatusEvent`, `Review`, `ReviewVote`, `Dispute`, `WishlistItem`, `SellerAlert`, `RefundRequest`, `Notification`, `ShippingAddress`) plus `schema_migrations` for idempotent versioned SQL migrations.

---

## Product Capabilities

| Portal | Routes | What It Handles |
| --- | --- | --- |
| **Buyer Storefront** | `/`, `/product/[id]`, `/cart`, `/wishlist`, `/wishlist/shared/[token]`, `/orders`, `/orders/[id]`, `/account` | Debounced catalog search (GIN FTS + `ILIKE`), category/price/stock filters, 5 sort modes, personalized & product-level recommendations, revocable shareable wishlists, verified-purchase reviews (`Delivered` orders only) with helpful votes & AI sentiment summaries, cart CRUD with coupon validation, idempotent checkout (`card`, `upi`, `wallet`), step-by-step order tracking (`Placed → Packed → Shipped → Delivered`), pre-shipment cancellation, refund requests, and disputes. |
| **Seller Dashboard** | `/dashboard` | URL-synced workspace (`analytics`, `alerts`, `inventory`, `coupons`, `orders`, `disputes`), gross/net revenue tracking adjusted for discounts and partial refunds, `7d`/`30d`/`90d` & custom date windows (up to 366 days), formula-safe CSV export, deduplicated low-stock/out-of-stock alerts with auto-resolution on restock, product & seller-scoped coupon CRUD, AI description drafting, and PII-redacted order/dispute views. |
| **Operations Console** | `/ops` | FIFO oldest-first fulfillment queue (toggleable to newest-first), status/search/"assigned to me" filters, order claiming, single and bulk `Mark Packed` transitions, tracking number & fulfillment note capture, pre-shipment cancellation with reason logging, queue backlog KPIs, and inventory watch links. |
| **Admin Console** | `/admin` | URL-synced workspace (`analytics`, `users`, `products`, `coupons`, `refunds`, `disputes`), platform-wide analytics (category sales, coupon impact, seller leaderboard) with CSV export, user lifecycle controls (role changes, deactivate/reactivate, soft-delete) with confirmation modals and immediate session + WebSocket revocation, global catalog/coupon CRUD, refund processing with partial-refund restock protection, and dispute resolution. |
| **Auth & Account** | `/login`, `/signup`, `/account` | bcrypt hashing (72-byte max + constant-time unknown-email check), HS256 JWTs (`72h` TTL) in `HttpOnly; SameSite=Lax` cookies (plus `Bearer` header support), public self-signup restricted to `buyer`/`seller`, CLI provisioning for `admin`/`operations`, profile & rate-limited password updates, and saved shipping addresses. |
| **Real-Time & GenAI** | Global header bell & chat widget | Persistent WebSocket notifications (`Origin`-validated, 30s ping / 60s pong heartbeat, exponential-backoff reconnect, polling fallback). Role-aware GenAI assistant (`POST /api/ai/chat`), cached review summaries (`6h` TTL per review fingerprint, max 500 entries), and product description generation supporting **Gemini**, **OpenAI-compatible APIs**, or deterministic PostgreSQL-grounded fallback. |

---

## Engineering & Security Highlights

| Invariant | How It Is Enforced |
| --- | --- |
| **Zero overselling under concurrency** | Cart items are sorted deterministically by `product_id` and locked via `SELECT ... FOR UPDATE` to prevent deadlocks and double-spends. Stock decrements and coupon redemptions execute conditional SQL `UPDATE`s verifying `RowsAffected == 1`. |
| **Idempotent checkout** | `POST /api/orders/checkout` accepts `Idempotency-Key` (header or JSON body) backed by partial unique index `idx_orders_buyer_idempotency`. Sequential or concurrent retries replay the original `200 OK` or `402 Payment Required` response with `replayed: true`. |
| **Exact money & schema guardrails** | All monetary fields use `NUMERIC(10,2)`. Embedded migration `0001_constraints_and_money.sql` converts legacy float columns, adds `NOT VALID` `CHECK` constraints for safe upgrades (positive prices/quantities, non-negative stock/totals, ratings `1–5`, valid status enums), and enforces partial unique indexes for active alerts, disputes, and idempotency keys. |
| **Full-text catalog search** | Embedded migration `0002_product_fulltext_search.sql` creates GIN index `idx_products_fts` over `title`, `description`, `category`, and `sku`, combining `websearch_to_tsquery` ranking semantics with escaped `ILIKE` matching. |
| **Immediate session revocation** | Every authenticated request verifies `role`, `is_active`, and `token_version` (`tv` claim) against PostgreSQL. Logout, password changes, role demotions, and account bans invalidate active JWTs and close live WebSocket connections immediately. |
| **Strict vendor PII isolation** | Seller order and dispute responses omit buyer names/emails, shipping addresses, payment metadata, coupon codes, and unrelated vendor totals. |
| **Formula-safe CSV & rate limits** | CSV exports neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`). Sliding-window limiters guard `/api/auth/login` (`20/min`), `/api/auth/signup` (`10/min`), `/api/auth/change-password` (`10/min`), and `/api/ai/chat` (`20/min`), with optional `TRUSTED_PROXY_HEADER` + `TRUSTED_PROXIES` for accurate client IP tracking behind reverse proxies. |
| **Prompt-injection & privacy controls for AI** | Buyer order history is queried and sent to external LLMs only when intent keywords match (`wantsBuyerOrdersContext`). Untrusted product and review text is wrapped inside `<untrusted_data>...</untrusted_data>` with closing-tag neutralization. Degraded fallback summaries are never cached. |
| **Fail-fast production config** | When `APP_ENV=production`, the server refuses to start with a short (`<32` chars) or placeholder `JWT_SECRET` and enforces `COOKIE_SECURE=true`. |

---

## Tech Stack

| Layer | Stack |
| --- | --- |
| **Frontend** | Next.js `16.1.6` (App Router), React `19.2.3`, TypeScript `5`, Tailwind CSS `4`, ESLint `9` |
| **Backend** | Go `1.26.3`, Fiber `v2.52.13`, GORM `v1.31.1`, `pgx/v5`, `gofiber/contrib/websocket`, `golang-jwt/jwt/v5`, `golang.org/x/crypto`, `godotenv`, `log/slog` |
| **Database** | PostgreSQL `16` |
| **GenAI (optional)** | Google Gemini (`gemini-3.5-flash-lite` default), OpenAI-compatible Chat Completions (`gpt-4o-mini` default), or built-in local DB fallback |
| **Tooling & CI** | Multi-stage Dockerfiles, Docker Compose, GitHub Actions, `go test -race` + PostgreSQL integration suite, `k6` |

---

## Repository Layout

```text
.
├── .github/workflows/ci.yml              # Backend vet/unit/integration/build, frontend checks, Docker builds
├── docker-compose.yml                    # PostgreSQL 16 + backend + frontend stack
├── docs/
│   └── architecture.md                   # System topology, ER diagram, invariants, scaling notes
├── scripts/
│   └── k6-catalog-and-checkout.js        # k6 load benchmark (catalog, FTS, readiness, optional checkout)
├── backend/
│   ├── Dockerfile                        # Multi-stage build shipping /app/api, /app/seed, /app/seed-demo
│   ├── .env.example                      # Backend environment variable template
│   ├── cmd/
│   │   ├── api/main.go                   # Fiber server bootstrap, middleware, graceful shutdown
│   │   ├── seed/main.go                  # CLI to provision admin, operations, seller, or buyer accounts
│   │   └── seed-demo/main.go             # Idempotent sample users, 8 products, and 2 coupons
│   └── internal/
│       ├── config/                       # Env loading & production secret validation
│       ├── database/
│       │   ├── db.go                     # Pool config, AutoMigrate, Ping/Close
│       │   ├── migrate.go                # Embedded SQL migration runner (schema_migrations)
│       │   └── migrations/               # 0001_constraints_and_money.sql, 0002_product_fulltext_search.sql
│       ├── handlers/                     # REST, WebSocket, analytics, GenAI, unit & integration tests
│       ├── middleware/                   # Live-DB RBAC, OptionalAuth, sliding-window rate limiter
│       ├── models/                       # 17 GORM models + BaseModel
│       └── routes/                       # /api route registration & RBAC matrix tests
└── frontend/
    ├── Dockerfile                        # Multi-stage Next.js production image (non-root user)
    ├── next.config.ts                    # /api/:path* rewrite proxy to BACKEND_ORIGIN
    ├── app/
    │   ├── (auth)/                       # /login, /signup
    │   ├── (buyer)/                      # /, /product/[id], /cart, /wishlist(/shared/[token]), /orders(/[id]), /account
    │   ├── (seller)/                     # /dashboard
    │   ├── (ops)/                        # /ops
    │   └── (admin)/                      # /admin
    ├── components/                       # AIChatWidget, NotificationBell, OrderStepper, MiniCharts, RoleGuard, etc.
    ├── context/                          # AuthContext, NotificationContext (WS + polling), ToastContext
    └── lib/                              # apiFetch wrapper, formatters, shared TypeScript types
```

---

## Getting Started

### Docker Compose (Recommended)

Requires Docker with Compose v2. Starts PostgreSQL 16, the Go API (`:8080`), and the Next.js frontend (`:3000`):

```powershell
$env:JWT_SECRET="replace-with-a-strong-random-secret-at-least-32-chars"
docker compose up --build
```
*(macOS/Linux: `JWT_SECRET="$(openssl rand -hex 32)" docker compose up --build`)*

Provision privileged accounts and the idempotent sample catalog inside the running `backend` container (`SEED_PASSWORD` must be at least 8 characters):

```powershell
docker compose exec -e SEED_PASSWORD="ChangeMeStrong123!" backend /app/seed -role admin -name "Site Admin" -email "admin@example.com"
docker compose exec -e SEED_PASSWORD="ChangeMeStrong123!" backend /app/seed -role operations -name "Ops Lead" -email "ops@example.com"
docker compose exec -e SEED_PASSWORD="ChangeMeStrong123!" backend /app/seed-demo
```

Open `http://localhost:3000` (API readiness check: `http://localhost:8080/api/readyz`).

### Local Development

Requires Go `1.26+`, Node.js `22+`, npm, and PostgreSQL `16`.

1. **Configure and start the backend:**
   ```powershell
   cd backend
   Copy-Item .env.example .env
   # Set DATABASE_URL and a 32+ char JWT_SECRET in backend/.env
   # (Optionally set GEMINI_API_KEY or OPENAI_API_KEY)
   go run ./cmd/api
   ```
   Startup automatically runs GORM `AutoMigrate`, applies embedded SQL migrations, and listens on `http://localhost:8080`.

2. **Seed admin, operations, and sample catalog:**
   ```powershell
   cd backend
   $env:SEED_PASSWORD="ChangeMeStrong123!"
   go run ./cmd/seed -role admin -name "Site Admin" -email "admin@example.com"
   go run ./cmd/seed -role operations -name "Ops Lead" -email "ops@example.com"
   go run ./cmd/seed-demo
   Remove-Item Env:SEED_PASSWORD
   ```
   *(macOS/Linux: prefix each command with `SEED_PASSWORD="ChangeMeStrong123!"`.)*

3. **Start the frontend:**
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
   Open `http://localhost:3000`.

---

## Configuration

### Backend (`backend/.env`)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string. |
| `JWT_SECRET` | Yes | — | HS256 signing key (`>=32` non-placeholder chars enforced when `APP_ENV=production`). |
| `FRONTEND_ORIGIN` | No | `http://localhost:3000` | Comma-separated allowed origins for CORS (with credentials) and WebSocket `Origin` checks. |
| `PORT` | No | `8080` | HTTP server listen port. |
| `APP_ENV` | No | `development` | `production` enables JSON `slog` output, strict `JWT_SECRET` checks, and `COOKIE_SECURE=true`. |
| `COOKIE_SECURE` | No | `false` | Sets the `Secure` attribute on the `access_token` cookie (always `true` in production). |
| `TRUSTED_PROXY_HEADER` | No | *(empty)* | Client IP header when behind a reverse proxy (e.g. `X-Forwarded-For`). |
| `TRUSTED_PROXIES` | No | *(empty)* | Comma-separated trusted proxy IPs/CIDRs (used together with `TRUSTED_PROXY_HEADER`). |
| `AI_PROVIDER` | No | `auto` | `auto` (Gemini → OpenAI → local fallback), `gemini`, `openai`, or `local`. |
| `GEMINI_API_KEY` | No | *(empty)* | Enables live Gemini calls for chat, review summaries, and description drafting. |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model ID. |
| `OPENAI_API_KEY` | No | *(empty)* | Enables live OpenAI-compatible Chat Completions calls. |
| `OPENAI_MODEL` | No | `gpt-4o-mini` | Model ID for the OpenAI-compatible provider. |
| `OPENAI_BASE_URL` | No | `https://api.openai.com/v1` | Base URL for OpenAI or any compatible endpoint. |

### Frontend (`frontend/.env.local` or Docker build args)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `BACKEND_ORIGIN` | No | `http://localhost:8080` | Upstream origin for Next.js `/api/:path*` HTTP rewrites. |
| `NEXT_PUBLIC_WS_ORIGIN` | Custom host only | *(auto)* | WebSocket base URL (e.g. `wss://api.yourdomain.com`). Build-time variable; defaults to port `8080` on `localhost:3000` / `127.0.0.1:3000` and same-host elsewhere. |

---

## Testing Checkout & Roles Locally

### Built-In Sandbox Payment Adapter

Checkout ships with a deterministic payment adapter so full order, cancellation, refund, and dispute flows run without external keys:

| Method | Approves | Declines (`402 Payment Required`) |
| --- | --- | --- |
| `card` | `1234-mock` | `0000-fail` (or any other value) |
| `upi` | `mock@upi` | `fail@upi` (or any other value) |
| `wallet` | `mock-wallet` | `fail-wallet` (or any other value) |

Pass an `Idempotency-Key` header (or `idempotency_key` body field) to `POST /api/orders/checkout` to exercise replay protection. The cart UI generates a UUID per attempt and rotates it whenever cart items, address, coupon, or payment inputs change.

### Seeded Accounts & Coupons (`cmd/seed-demo`)

All accounts created by `cmd/seed-demo` use the password passed via `SEED_PASSWORD` / `-password`:

| Name | Email | Role | Included Data |
| --- | --- | --- | --- |
| Studio North | `seller1@bazaar.local` | `seller` | 4 products (including low-stock and out-of-stock states) |
| Field Supply | `seller2@bazaar.local` | `seller` | 4 products (including a low-stock item) |
| Demo Buyer | `buyer@bazaar.local` | `buyer` | Ready-to-shop buyer account |

Seeded coupons (valid for 3 months from seed time):
- **`NORTH20`** — `20%` off **Studio North** items only (minimum `$25`, usage limit `25`).
- **`WELCOME10`** — `10%` off the entire cart (platform-wide, no minimum or usage cap).

---

## API Reference

All routes are mounted under `/api` ([backend/internal/routes/routes.go](backend/internal/routes/routes.go)). Protected endpoints accept either the `access_token` HttpOnly cookie or `Authorization: Bearer <jwt>`.

| Domain | Endpoints | Access |
| --- | --- | --- |
| **Health** | `GET /health`, `GET /readyz` | Public |
| **Auth & Account** | `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout` | Public (`logout`: optional auth; revokes `token_version` & WS) |
| | `GET /auth/me`, `PATCH /auth/me`, `POST /auth/change-password` | Authenticated |
| | `GET /addresses`, `POST /addresses`, `PATCH /addresses/:id`, `DELETE /addresses/:id` | Authenticated |
| **Catalog & Recs** | `GET /products`, `GET /products/categories`, `GET /products/:id`, `GET /products/:id/recommendations` | Public |
| | `GET /recommendations`, `GET /products/:id/reviews`, `GET /products/:id/reviews/summary` | Public / Optional auth |
| **GenAI** | `GET /ai/status`, `POST /ai/chat` | Public / Optional auth (`chat` adapts to role) |
| | `POST /ai/generate-description` | `seller`, `admin` |
| **Wishlist** | `GET /wishlist`, `POST /wishlist`, `DELETE /wishlist/:productId`, `POST /wishlist/:productId/move-to-cart`, `POST /wishlist/share`, `DELETE /wishlist/share` | `buyer` |
| | `GET /wishlist/shared/:token` | Public |
| **Seller Inventory & Alerts** | `GET /seller/products`, `GET /seller/alerts`, `PATCH /seller/alerts/:id/read`, `POST /seller/alerts/read-all`, `POST /products`, `PUT /products/:id`, `DELETE /products/:id` | `seller`, `admin` |
| **Coupons** | `GET /coupons/available` | Public |
| | `GET /coupons`, `POST /coupons`, `PATCH /coupons/:id`, `DELETE /coupons/:id` | `seller`, `admin` |
| | `POST /coupons/validate` | `buyer` |
| **Cart** | `GET /cart`, `POST /cart`, `DELETE /cart`, `PATCH /cart/items/:id`, `DELETE /cart/items/:id` | `buyer` |
| **Orders & Refunds** | `GET /orders` | Authenticated (role-scoped) |
| | `POST /orders/checkout` (`Idempotency-Key`), `POST /orders/:id/refund` | `buyer` |
| | `GET /orders/track/:id`, `GET /refunds` | `buyer`, `seller`, `operations`, `admin` |
| | `POST /orders/:id/claim`, `PATCH /orders/:id/status` | `operations`, `admin` |
| | `POST /orders/:id/cancel` | `buyer`, `operations`, `admin` |
| **Reviews** | `POST /products/:id/reviews`, `PUT /products/:id/reviews/:reviewId` | `buyer` |
| | `DELETE /products/:id/reviews/:reviewId` | `buyer`, `admin` |
| | `POST /products/:id/reviews/:reviewId/reply` | `seller`, `admin` |
| | `POST /products/:id/reviews/:reviewId/helpful` | Authenticated |
| **Disputes** | `POST /orders/:id/dispute` | `buyer` |
| | `GET /disputes` | `buyer`, `seller` |
| | `POST /disputes/:id/seller-response` | `seller` |
| **Notifications** | `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`, `GET /ws/notifications` | Authenticated |
| **Admin** | `GET /admin/users`, `PATCH /admin/users/:id`, `DELETE /admin/users/:id`, `GET /admin/disputes`, `PATCH /admin/disputes/:id`, `PATCH /admin/refunds/:id` | `admin` |
| **Analytics** | `GET /analytics/` | `operations`, `admin` |
| | `GET /analytics/seller` | `seller`, `admin` |
| | `GET /analytics/export` | `seller`, `operations`, `admin` |

**Notable Query Parameters:**
- `GET /api/products` — `page`, `limit` (default `12`, max `100`), `search` (GIN FTS + `ILIKE`), `category`, `seller_id`, `min_price`, `max_price`, `in_stock` (`true`/`false`/`1`/`0`), `sort` (`newest`, `price_asc`, `price_desc`, `rating_desc`, `popular`).
- `GET /api/analytics/*` — `range` (`7d`, `30d`, `90d`; default `30d`) or `start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` (max `366` days); optional `seller_id` for admin queries on `/analytics/seller` and `/analytics/export`.

---

## Verification, CI & Load Testing

Every push and pull request to `main` runs GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)):

1. **Backend:** `go vet ./...`, unit/RBAC/AI-eval tests with `-race`, PostgreSQL 16 integration & concurrency tests (`-tags=integration -race`), and `go build ./...`.
2. **Frontend:** `npm ci`, `npx tsc --noEmit --incremental false`, `npm run lint`, and `npm run build`.
3. **Containers:** Builds both [backend/Dockerfile](backend/Dockerfile) and [frontend/Dockerfile](frontend/Dockerfile).

The PostgreSQL integration suite (`backend/internal/handlers/integration_test.go`) explicitly verifies:
- Migration idempotency and SQL `CHECK` constraint enforcement
- Concurrent last-unit checkout without overselling
- Sequential and concurrent `Idempotency-Key` checkout replays
- Concurrent final coupon redemption respecting `usage_limit`
- Partial-refund guard preventing whole-order restocking

### Run Locally

```powershell
# Backend unit, middleware, RBAC matrix, and AI eval tests
cd backend
go vet ./...
go test -race ./...
go build ./...

# Backend PostgreSQL integration & concurrency tests
$env:TEST_DATABASE_URL="postgres://postgres:postgres@127.0.0.1:5432/marketplace_test?sslmode=disable"
go test -tags=integration -race -v ./internal/handlers/...
Remove-Item Env:TEST_DATABASE_URL

# Frontend checks
cd ../frontend
npx tsc --noEmit --incremental false
npm run lint
npm run build
```

### k6 Load Benchmark

[scripts/k6-catalog-and-checkout.js](scripts/k6-catalog-and-checkout.js) ramps up to 25 virtual users across catalog listing, GIN full-text search, and `/api/readyz` (thresholds: `<1%` failed requests, `p(95) < 300ms`):

```powershell
cd ..
k6 run -e BASE_URL=http://localhost:8080 scripts/k6-catalog-and-checkout.js

# Optional: include authenticated idempotent checkout load
k6 run -e BASE_URL=http://localhost:8080 `
  -e BUYER_EMAIL=buyer@bazaar.local `
  -e BUYER_PASSWORD=ChangeMeStrong123! `
  -e ENABLE_CHECKOUT=true `
  -e PRODUCT_ID=1 `
  scripts/k6-catalog-and-checkout.js
```

---

## Design Trade-Offs & Scaling Path

Documented in full in [docs/architecture.md](docs/architecture.md):

- **Shared runtime state:** The WebSocket hub, rate limiters, and AI review summary cache are currently in-memory per process to keep single-node operations simple. Scaling horizontally across multiple API replicas moves these to Redis Pub/Sub and a shared cache/limiter store.
- **Per-vendor fulfillment:** Orders currently track a single status across vendors on `orders`; independent multi-vendor shipping and partial captures would introduce a `vendor_orders` child table.
- **Guaranteed event delivery:** Post-commit notifications dispatch in goroutines after `tx.Commit()`; crash-safe delivery across sudden shutdowns would adopt a transactional outbox table.
- **External payment gateway:** Replacing the deterministic mock adapter with a PSP such as Stripe moves network calls outside the database transaction and reconciles state via signed webhooks.

---

## License

MIT — see [LICENSE](LICENSE).
