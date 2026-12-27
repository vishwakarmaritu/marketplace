# BAZAAR Frontend

Next.js 16 (App Router + Tailwind CSS v4) web client for the **BAZAAR Multi-Vendor Marketplace**.

## Local Development

1. Copy `.env.example` to `.env.local` if you need to override the backend origin (defaults to `http://localhost:8080`).
2. Install dependencies and start the dev server:

```powershell
npm install
npm run dev
```

Open `http://localhost:3000`. All `/api/:path*` requests are proxied to `BACKEND_ORIGIN` via `next.config.ts`. For production WebSocket notifications, set `NEXT_PUBLIC_WS_ORIGIN` or reverse-proxy `/api/ws/notifications`.

## Verification

```powershell
npm run lint
npx tsc --noEmit
npm run build
```

See the root [README.md](../README.md) for full architecture, backend setup, Docker Compose quickstart, and API documentation.
