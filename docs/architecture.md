# Architecture & Engineering Design Notes

This document summarizes BAZAAR's system design, concurrency guarantees, deployment topology, and known single-instance scaling boundaries.

## System Topology

```mermaid
flowchart LR
    Browser["Browser (Next.js App Router)"]
    Next["Next.js 16 Frontend\n(/api/* HTTP proxy)"]
    API["Go Fiber v2 API\n(slog, helmet, rate limit, graceful SIGTERM)"]
    WS["WebSocket Notification Hub\n(/api/ws/notifications)"]
    PG[("PostgreSQL 16\n(SQL migrations, GIN FTS, numeric(10,2))")]
    LLM["Gemini / OpenAI-compatible API\n(optional; local DB fallback)"]

    Browser -->|"HTTP + HttpOnly JWT cookie"| Next
    Next -->|"Reverse proxy /api/*"| API
    Browser -->|"Direct WS upgrade (NEXT_PUBLIC_WS_ORIGIN)"| WS
    API --- WS
    API -->|"pgx / GORM + FOR UPDATE locks"| PG
    API -->|"Intent-gated, <untrusted_data> delimited"| LLM
```

## Core Entity Relationships

```mermaid
erDiagram
    USER ||--o{ PRODUCT : sells
    USER ||--o{ ORDER : places
    USER ||--o{ CART : owns
    USER ||--o{ SHIPPING_ADDRESS : saves
    USER ||--o{ NOTIFICATION : receives
    USER ||--o{ WISHLIST_ITEM : saves
    CART ||--o{ CART_ITEM : contains
    PRODUCT ||--o{ CART_ITEM : referenced_by
    ORDER ||--o{ ORDER_ITEM : contains
    PRODUCT ||--o{ ORDER_ITEM : ordered_as
    ORDER ||--|| PAYMENT : paid_by
    ORDER ||--o{ ORDER_STATUS_EVENT : tracks
    ORDER ||--o{ REFUND_REQUEST : refunds
    ORDER ||--o{ DISPUTE : disputed_in
    COUPON ||--o{ ORDER : discounts
    PRODUCT ||--o{ REVIEW : receives
    PRODUCT ||--o{ SELLER_ALERT : triggers
```

## Concurrency, Money & Security Invariants

1. **Deterministic Locking on Checkout:**
   - Products in a buyer's cart are sorted by `product_id` and locked via `SELECT ... FOR UPDATE` before stock verification, preventing deadlocks and overselling under concurrent requests.
   - Inventory decrements and coupon redemptions use conditional SQL updates (`WHERE stock >= ?` and `WHERE usage_limit IS NULL OR used_count < usage_limit`) and verify `RowsAffected == 1`.
2. **Idempotent Checkout (`Idempotency-Key`):**
   - `orders` enforces a partial unique index on `(buyer_id, idempotency_key)` where `idempotency_key IS NOT NULL AND idempotency_key <> '' AND deleted_at IS NULL`.
   - Sequential or concurrent retries carrying the same `Idempotency-Key` replay the original order (`200 OK` or `402 Payment Required` with `replayed: true`) instead of deducting stock twice.
3. **Exact Monetary Storage & Constraints:**
   - Monetary columns (`products.price`, `orders.subtotal`, `orders.discount_amount`, `orders.total_amount`, `order_items.price`, `payments.amount`, `refund_requests.amount`, `coupons.min_order_amount`) use `NUMERIC(10,2)`.
   - Embedded SQL migrations (`backend/internal/database/migrations/`) record versions in `schema_migrations` and add `CHECK` constraints (`NOT VALID` for safe upgrades on legacy data) alongside partial unique indexes and a GIN full-text index (`idx_products_fts`).
4. **Live-DB RBAC & Revocation:**
   - Every authenticated request checks active status, current role, and `token_version` against PostgreSQL so bans, role demotions, and password changes revoke active JWT cookies and WebSocket sessions immediately.
5. **Seller PII Redaction:**
   - Sellers receive `SellerOrderResponse` and `SellerDisputeSummary`, omitting buyer name/email, shipping address, payment details, coupon codes, and full multi-vendor order totals.
6. **GenAI Safety & Reliability:**
   - Buyer order history is queried and sent to external LLMs only when intent keywords match (`wantsBuyerOrdersContext`).
   - All product, highlight, and review text is wrapped inside `<untrusted_data>...</untrusted_data>` tags with closing-tag neutralization to mitigate prompt injection.
   - When no API key is configured or an upstream LLM fails, requests gracefully fall back to deterministic PostgreSQL-grounded responses without caching degraded output.

## Deployment Notes & Scaling Boundaries

- **WebSocket Origin:** Next.js rewrites do not proxy WebSocket upgrades. In production, deploy the Go API behind a TLS host (e.g. Render, Fly.io, Railway) and set `NEXT_PUBLIC_WS_ORIGIN=wss://api.yourdomain.com` on the frontend build, or route `/api/ws/notifications` directly through an ingress/reverse proxy.
- **Trusted Proxy Headers:** Configure `TRUSTED_PROXY_HEADER=X-Forwarded-For` and `TRUSTED_PROXIES` on the backend so guest AI and auth rate limits key on client IP rather than the proxy IP.
- **Single-Instance Boundaries (Known Future Upgrades):**
  - The WebSocket hub, sliding-window rate limiter, and AI review summary cache are currently in-memory per process; multi-replica horizontal scaling requires Redis Pub/Sub and a shared rate-limit/cache store.
  - Multi-vendor fulfillment currently tracks a single order status across sellers (`orders` table); independent per-vendor tracking would introduce a `vendor_orders` child table.
  - Post-commit notifications run in goroutines after `tx.Commit()`; guaranteed delivery across sudden `SIGTERM`/crashes would use a transactional outbox table.
  - Payments currently run against a deterministic sandbox provider (`card=1234-mock`, `upi=mock@upi`, `wallet=mock-wallet`); swapping in Stripe test mode should move external API calls outside the DB transaction with verified webhooks.
