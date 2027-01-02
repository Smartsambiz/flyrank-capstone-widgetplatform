# FlyRank Capstone - Embeddable Widget Platform

An embeddable widget and lead-capture platform built with Node.js and Express.

## Status

Core implementation complete: Phase 1 design, Phase 2 delivery foundations, and Phase 3 hardened submissions/dashboard.

## Documentation

- [DESIGN.md](DESIGN.md) — system architecture and scope
- [API_CONTRACT.md](API_CONTRACT.md) — data model and endpoint contracts
- [EVIDENCE.md](EVIDENCE.md) — verification proofs
- [BUILDLOG.md](BUILDLOG.md) — AI usage and manual corrections
- [capstone.yaml](capstone.yaml) — evaluator manifest

## Architecture

```text
Widget Owner
  -> Bearer JWT
  -> Widget and Dashboard APIs
  -> Tenant-scoped Prisma queries
  -> SQLite/PostgreSQL-compatible persistence

Customer Website
  -> widget.v1.js
  -> Public widget config
  -> Rendered form

Website Visitor
  -> OPTIONS/POST /api/submissions
  -> Express validation
  -> IP and widget rate limits
  -> Honeypot spam check
  -> Geo provider A -> provider B -> null
  -> SQLite submission
  -> Retried webhook/log side effect
```

## Setup

Requirements:

- Node.js 24 or newer
- npm

Run locally:

```powershell
npm install
Copy-Item .env.example .env
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

The API health endpoint is available at `http://localhost:3000/api/health`.

Start the second-origin customer test page in another terminal:

```powershell
npm run customer
```

Open `http://localhost:3001?id=YOUR_WIDGET_ID`.

Run the test suite:

```powershell
npm test
```

## Database

SQLite is used for local development, with Prisma migrations stored in `prisma/migrations/`. The local database file is ignored by Git.

## Authentication

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/auth/register` | Create a tenant and owner |
| `POST` | `/api/auth/login` | Authenticate and receive a JWT |
| `GET` | `/api/auth/me` | Return the authenticated owner and tenant |
| `GET` | `/api/tenant/check/:tenantId` | Reject access to another tenant |

## Widget Management

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/widgets` | Create a tenant-owned widget |
| `GET` | `/api/widgets` | List the tenant's widgets |
| `GET` | `/api/widgets/:id` | Read one tenant-owned widget |
| `PATCH` | `/api/widgets/:id` | Update one tenant-owned widget |
| `DELETE` | `/api/widgets/:id` | Delete one tenant-owned widget |

Every widget route requires a bearer token. Every database read and mutation includes the authenticated tenant ID.

## Public Widget Delivery

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/widgets/:id/embed` | Return a tenant-owned widget embed snippet |
| `GET` | `/api/widgets/:id/config` | Return cached public widget configuration |
| `GET` | `/widgets/widget.v1.js` | Return the immutable versioned JavaScript bundle |

The bundle is cached for one year. Widget configuration is cached for 60 seconds. Both public routes permit cross-origin browser access.

## Public Submissions

| Method | Route | Purpose |
|---|---|---|
| `OPTIONS` | `/api/submissions` | Answer browser CORS preflight |
| `POST` | `/api/submissions` | Validate and store a public widget submission |

A submission request contains `widgetId`, `values`, and optional `honeypot`, `website`, and `idempotencyKey` fields.

## Abuse Protection

Public submissions are checked by two in-memory rate limiters:

- Per-IP limit: `RATE_LIMIT_IP_MAX` requests during `RATE_LIMIT_WINDOW_MS`
- Per-widget limit: `RATE_LIMIT_WIDGET_MAX` requests during `RATE_LIMIT_WINDOW_MS`

Both limits return `429 Too Many Requests` with a JSON error and reset after the configured window.

## Owner Dashboard

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/submissions` | List tenant submissions with widget/date filters and pagination |
| `GET` | `/api/submissions/:id` | Read one tenant submission |
| `GET` | `/api/dashboard/stats` | Return tenant totals, per-widget counts, daily counts, and geo breakdown |

Dashboard routes require a bearer token. Every submission query uses the tenant ID from the verified JWT.

## Geo Enrichment

Each public submission has its visitor IP checked by two providers:

1. `ip-api.com`
2. `ipapi.co`

If provider A fails, the API tries provider B. If both fail, the submission is still stored with `geo: null`.

Geo lookups are skipped for private and loopback addresses. Provider calls use `GEO_PROVIDER_TIMEOUT_MS` and must not prevent submission storage.

## Safe Side Effects

After a submission is stored, the API schedules a secondary notification job:

- Webhook delivery is attempted after storage
- A missing webhook URL logs the notification locally
- Failed delivery retries with a bounded delay
- Exhausted retries trigger a logged failure alert
- Side-effect failure never changes or removes the stored submission

Owner routes require:

```http
Authorization: Bearer <access-token>
```

## Limitations

- SQLite is used locally; PostgreSQL support can be added later through Prisma.
- The core uses local in-memory rate-limit counters.
- The side-effect queue is in-process and is not a durable distributed worker.
- Geo providers are real APIs with deterministic injected mocks for tests.
- The customer page and widget are local demonstrations, not production hosting or a CDN.
