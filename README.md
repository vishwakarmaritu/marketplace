# BAZAAR — Multi-Vendor Marketplace

A full-stack multi-vendor marketplace built with **Next.js 16 (App Router + Tailwind CSS v4)**, **Go (Fiber v2 + GORM)**, and **PostgreSQL** (works with Neon or local Postgres). Styled with a minimal brutalist UI and backed by HttpOnly cookie auth, strict RBAC across 4 roles, analytics, and a role-aware GenAI assistant.

---

## Features

- **Auth & RBAC:** Signup/login/logout with bcrypt passwords and HS256 JWTs issued as `HttpOnly; SameSite=Lax` cookies (plus `Authorization: Bearer` support for API clients). Public signup allows `buyer` and `seller`; `admin` and `operations` accounts are provisioned via CLI.
- **Buyer Storefront (`/`):** Keyword search (title & description), min/max price & in-stock filters, sorting, pagination, wishlist (`/wishlist`), product recommendations, product detail with verified-purchase reviews (`Delivered` orders only) and AI review summaries, full cart CRUD, seller-scoped/platform coupon preview, mock checkout (`card`, `upi`, `wallet`), order tracking timeline (`Placed → Packed → Shipped → Delivered`), pre-shipment cancellation, post-delivery refund requests, and order disputes.
- **Seller Portal (`/dashboard`):** Scoped analytics (net/gross revenue accounting for coupon discounts, `7d`/`30d`/`90d` trends including placed/cancelled/refunded order volume, status pipeline, top products, stock watch), low-stock alerts tab (per-product thresholds with one-click restock), inventory CRUD with quick stock adjustment & AI description drafts (with undo), seller-scoped coupons (apply strictly to that seller's items), and seller-scoped order view.
- **Operations Portal (`/ops`):** Status-filtered fulfillment queue, optional tracking number & note, strict forward-only transitions (`Placed → Packed → Shipped → Delivered`), pre-shipment cancellation, and inventory alerts.
- **Admin Console (`/admin`):** Platform analytics (`7d`/`30d`/`90d` trends, coupon impact, seller leaderboard), user management (role updates, deactivate/reactivate, ban/delete with self-protection & live WS disconnect), catalog moderation (with AI description drafts & undo), refund review/processing (with optional restock), and dispute resolution (with custom responses & optional linked refund request creation).
- **Real-Time Notifications:** Persistent in-app bell backed by `GET /api/notifications` and WebSocket stream `GET /api/ws/notifications` (with 30s HTTP polling fallback).
- **AI Assistant (`Ask AI [*]`):** Role-aware floating assistant backed by `POST /api/ai/chat` and `GET /api/ai/status`, plus `GET /api/products/:id/reviews/summary` and `POST /api/ai/generate-description`. Supports live **Gemini** or **OpenAI-compatible** APIs, and gracefully falls back to deterministic PostgreSQL-grounded replies (`local_fallback`) when no key is set.

---

## Architecture

- **Frontend (`frontend/`):** Next.js 16 proxies `/api/:path*` to `BACKEND_ORIGIN` via [frontend/next.config.ts](frontend/next.config.ts) so browser requests stay same-origin and cookies flow automatically. WebSocket upgrades are **not** proxied by Next.js rewrites: local dev (`localhost:3000`) connects directly to `ws://localhost:8080/api/ws/notifications`, and production builds can set `NEXT_PUBLIC_WS_ORIGIN` (e.g., `wss://api.example.com`) or terminate `/api/ws/notifications` at a reverse proxy.
- **Backend (`backend/`):** Go Fiber v2 REST + WebSocket API using GORM `AutoMigrate` for 17 models (`User`, `Product`, `Coupon`, `Cart`, `CartItem`, `Order`, `OrderItem`, `Payment`, `OrderStatusEvent`, `Review`, `ReviewVote`, `Dispute`, `WishlistItem`, `SellerAlert`, `RefundRequest`, `Notification`, `ShippingAddress`). Note: the WebSocket hub, AI rate limiter, and AI review summary cache are currently single-process in-memory stores.
- **Database:** PostgreSQL (Neon or Docker `postgres:16-alpine`).

---

## Quickstart (Local Dev with Neon or Local Postgres)

### 1. Configure Backend
```powershell
cd backend
Copy-Item .env.example .env
```
Edit `backend/.env`:
- `DATABASE_URL` — your Neon or local PostgreSQL connection string
- `JWT_SECRET` — strong random secret (32+ chars; generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
- `FRONTEND_ORIGIN` — default `http://localhost:3000`
- Optional AI vars: `GEMINI_API_KEY` (or `OPENAI_API_KEY`) and `AI_PROVIDER=auto|gemini|openai|local`

### 2. Start the Go API
```powershell
cd backend
go mod tidy
go run ./cmd/api
```
The server migrates schemas automatically and listens on `http://localhost:8080`.

### 3. Provision Admin & Operations Accounts (CLI)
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
*(Optional: create `frontend/.env.local` with `BACKEND_ORIGIN=http://localhost:8080` if your backend runs elsewhere.)*

Open `http://localhost:3000`.

---

## Quickstart (Docker Compose — Local Postgres)

```powershell
$env:JWT_SECRET="replace-with-a-strong-random-secret-at-least-32-chars"
# Optional: $env:GEMINI_API_KEY="your-key"
docker compose up --build
```
Seed privileged accounts inside the running backend container:
```powershell
docker compose exec -e SEED_PASSWORD="ChangeMeStrong123!" backend /app/seed -role admin -name "Site Admin" -email "admin@example.com"
docker compose exec -e SEED_PASSWORD="ChangeMeStrong123!" backend /app/seed -role operations -name "Ops Lead" -email "ops@example.com"
docker compose exec -e SEED_PASSWORD="ChangeMeStrong123!" backend /app/seed-demo
```

---

## Mock Payment & Coupon Test Credentials

| Method | Approves | Declines (`402`) |
| --- | --- | --- |
| `card` | `1234-mock` | `0000-fail` (or any other value) |
| `upi` | `mock@upi` | `fail@upi` (or any other value) |
| `wallet` | `mock-wallet` | `fail-wallet` (or any other value) |

When running `cmd/seed-demo`, two coupons are created:
- `NORTH20` — `20%` off **Studio North's** items only (min `$25`, usage limit `25`)
- `WELCOME10` — `10%` off the entire cart (platform-wide)

---

## GenAI Assistant Configuration

| Env Var | Default | Description |
| --- | --- | --- |
| `AI_PROVIDER` | `auto` | `auto`, `gemini`, `openai`, or `local` |
| `GEMINI_API_KEY` | *(empty)* | Google AI Studio key (sent via `x-goog-api-key` header) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID (uses `thinkingLevel: MINIMAL` and omits unsupported sampling params for Gemini 3.x; `thinkingBudget: 0` is kept for `2.5-flash`) |
| `OPENAI_API_KEY` | *(empty)* | OpenAI or OpenAI-compatible API key |
| `OPENAI_MODEL` | `gpt-4o-mini` | Model ID for `/chat/completions` |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Override for compatible providers |

Check active mode at `GET /api/ai/status`. When live providers are unconfigured or fail, the backend logs the exact upstream error and serves a database-grounded fallback answer with `warning`.

---

## API Overview

| Group | Endpoints | Roles |
| --- | --- | --- |
| Health & AI | `GET /api/health`, `GET /api/ai/status`, `POST /api/ai/chat`, `POST /api/ai/generate-description` | Public / Optional Auth (`generate-description`: `seller`, `admin`) |
| Auth & Account | `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET/PATCH /api/auth/me`, `POST /api/auth/change-password`, `GET/POST/PATCH/DELETE /api/addresses(/:id)` | Public (`me`, `change-password`, `addresses`: Auth) |
| Catalog & Recs | `GET /api/products`, `GET /api/products/categories`, `GET /api/products/:id`, `GET /api/recommendations`, `GET /api/products/:id/recommendations`, `GET /api/products/:id/reviews`, `GET /api/products/:id/reviews/summary` | Public / Optional Auth |
| Wishlist | `GET/POST /api/wishlist`, `POST/DELETE /api/wishlist/share`, `GET /api/wishlist/shared/:token`, `DELETE /api/wishlist/:productId`, `POST /api/wishlist/:productId/move-to-cart` | `buyer` (`shared/:token`: Public) |
| Seller Inventory & Alerts | `GET /api/seller/products`, `GET /api/seller/alerts`, `PATCH /api/seller/alerts/:id/read`, `POST /api/seller/alerts/read-all`, `POST /api/products`, `PUT /api/products/:id`, `DELETE /api/products/:id` | `seller`, `admin` |
| Coupons | `GET /api/coupons/available`, `GET/POST /api/coupons`, `PATCH/DELETE /api/coupons/:id`, `POST /api/coupons/validate` | Public (`available`), `seller`/`admin` (`validate`: `buyer`) |
| Cart | `GET/POST/DELETE /api/cart`, `PATCH/DELETE /api/cart/items/:id` | `buyer` |
| Orders & Refunds | `GET /api/orders`, `POST /api/orders/checkout`, `GET /api/orders/track/:id`, `POST /api/orders/:id/claim`, `PATCH /api/orders/:id/status`, `POST /api/orders/:id/cancel`, `POST /api/orders/:id/refund`, `GET /api/refunds` | Role-scoped (`claim`: ops/admin; `refunds`: buyer/seller/ops/admin) |
| Reviews | `POST /api/products/:id/reviews`, `PUT/DELETE /api/products/:id/reviews/:reviewId`, `POST /api/products/:id/reviews/:reviewId/reply`, `POST /api/products/:id/reviews/:reviewId/helpful` | `buyer` (delete/reply: +`admin`/`seller`; helpful: Auth) |
| Disputes | `POST /api/orders/:id/dispute`, `GET /api/disputes`, `POST /api/disputes/:id/seller-response` | `buyer` (`GET`: buyer/seller; `seller-response`: `seller`) |
| Notifications | `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`, `GET /api/ws/notifications` | Auth |
| Admin | `GET/PATCH/DELETE /api/admin/users(/:id)`, `GET/PATCH /api/admin/disputes(/:id)`, `PATCH /api/admin/refunds/:id` | `admin` |
| Analytics | `GET /api/analytics/?range=7d\|30d\|90d`, `GET /api/analytics/seller?range=7d\|30d\|90d`, `GET /api/analytics/export` | `admin`/`operations` (`seller`, `export`: +`seller`) |

---

## Verification & Tests

```powershell
# Backend
cd backend
go vet ./...
go test ./...
go build ./...

# Frontend
cd frontend
npm run lint
npx tsc --noEmit
npm run build
```

---

## License

See [LICENSE](LICENSE).
