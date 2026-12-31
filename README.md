# FlyRank Capstone - Embeddable Widget Platform

An embeddable widget and lead-capture platform built with Node.js and Express.

## Status

Phase 1: Design — API and data contracts defined  
Phase 2 foundation: Node.js, Express, Prisma, SQLite, Vitest, and Supertest initialized  
Authentication and tenant isolation implemented

## Documentation

- [DESIGN.md](DESIGN.md) — system architecture and scope
- [API_CONTRACT.md](API_CONTRACT.md) — data model and endpoint contracts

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
npm run dev
```

The API health endpoint is available at `http://localhost:3000/api/health`.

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

Owner routes require:

```http
Authorization: Bearer <access-token>
```
