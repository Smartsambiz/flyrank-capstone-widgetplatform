# API and Data Contract

## Authentication

Owner endpoints use a bearer JWT.

An authenticated request sends:

```http
Authorization: Bearer <access-token>
```

JWT claims contain `userId` and `tenantId`. Every tenant-owned query must use `tenantId` from the verified token, never a tenant identifier supplied by the client.

## Tenant Isolation Rule

Every read or write for widgets or submissions must include both the resource identifier and the authenticated tenant identifier.

Examples:

- Widget lookup: `tenantId + widgetId`
- Submission lookup: `tenantId + submissionId`
- Submission creation: `tenantId + active widgetId`

## Data Model

### Tenant

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `name` | String | Required, 1–120 characters |
| `createdAt` | Timestamp | Automatically set |
| `updatedAt` | Timestamp | Automatically updated |

### User

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `tenantId` | UUID | Required tenant foreign key |
| `email` | String | Unique, normalized email |
| `passwordHash` | String | Never returned by an API |
| `createdAt` | Timestamp | Automatically set |
| `updatedAt` | Timestamp | Automatically updated |

### Widget

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `tenantId` | UUID | Owning tenant |
| `type` | Enum | `signup`, `contact`, or `cta` |
| `title` | String | Required, 1–120 characters |
| `description` | String | Optional, maximum 500 characters |
| `fields` | JSON array | Ordered form field definitions |
| `buttonText` | String | Required, 1–60 characters |
| `displayOptions` | JSON object | Minimal display configuration |
| `isActive` | Boolean | Controls public delivery |
| `createdAt` | Timestamp | Automatically set |
| `updatedAt` | Timestamp | Automatically updated |

Indexes:

- Unique or composite: `(tenantId, id)`
- Lookup: `(tenantId, isActive)`

### Submission

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `tenantId` | UUID | Owning tenant |
| `widgetId` | UUID | Source widget |
| `values` | JSON object | Validated submitted field values |
| `visitorIp` | String | Stored for abuse protection and analytics |
| `geo` | JSON object | Optional country, region, city, or provider |
| `status` | Enum | `stored` |
| `idempotencyKey` | String | Optional public submission key; unique per widget |
| `createdAt` | Timestamp | Automatically set |

Indexes:

- `(tenantId, widgetId, createdAt)`
- `(tenantId, createdAt)`
- `(widgetId, idempotencyKey)` unique where the key exists

## Public and Owner API

### Authentication

| Method | Path | Auth | Success |
|---|---|---|---|
| `POST` | `/api/auth/register` | Public | `201` |
| `POST` | `/api/auth/login` | Public | `200` |

Register and login are public only for creating and starting an owner session. The login response contains an access token.

### Widget Management

| Method | Path | Auth | Success |
|---|---|---|---|
| `POST` | `/api/widgets` | Bearer token | `201` |
| `GET` | `/api/widgets` | Bearer token | `200` |
| `GET` | `/api/widgets/:id` | Bearer token | `200` |
| `PATCH` | `/api/widgets/:id` | Bearer token | `200` |
| `DELETE` | `/api/widgets/:id` | Bearer token | `204` |

Create or update request fields:

```text
type
title
description
fields
buttonText
displayOptions
isActive
```

`fields` is a bounded array of field definitions. Supported core field types are `text`, `email`, `tel`, and `textarea`.

Unauthorized requests return `401`. Missing resources or cross-tenant resources return `404`, preventing tenant discovery. Invalid JSON or model values return `400`.

### Public Widget Delivery

| Method | Path | Auth | Success |
|---|---|---|---|
| `GET` | `/widgets/widget.v1.js` | Public | `200` |
| `GET` | `/api/widgets/:id/config` | Public | `200` |
| `GET` | `/api/widgets/:id/embed` | Bearer token | `200` |

The versioned bundle URL is intentionally stable until a release changes it. The config response includes only public rendering data and must exclude tenant secrets.

Recommended headers:

- Bundle: `Cache-Control: public, max-age=31536000, immutable`
- Config: `Cache-Control: public, max-age=60`
- Public config: CORS permitted for third-party origins

### Public Submissions

| Method | Path | Auth | Success |
|---|---|---|---|
| `OPTIONS` | `/api/submissions` | Public | `204` |
| `POST` | `/api/submissions` | Public | `201` |

Example request:

```text
widgetId
values
website
honeypot
idempotencyKey
```

Rules:

- `widgetId` identifies the active widget.
- `values` must match the widget field definitions.
- `website` is a reserved honeypot field; an unexpected value rejects or silently discards the submission.
- `idempotencyKey` reuses the same stored submission for a repeated request.
- Request bodies are limited by a configured byte limit, such as 64 KB.
- Unknown fields are rejected rather than silently persisted.
- Invalid payloads return `400`, cross-origin failures return `204` or `200` for preflight, and oversized payloads return `413`.
- Spam submissions return an agreed non-success response, with no stored row.
- Rate-limit failures return `429` and a JSON error.

### Dashboard

| Method | Path | Auth | Success |
|---|---|---|---|
| `GET` | `/api/submissions` | Bearer token | `200` |
| `GET` | `/api/submissions/:id` | Bearer token | `200` |
| `GET` | `/api/dashboard/stats` | Bearer token | `200` |

Submission lists support `widgetId`, `from`, `to`, `page`, and `limit` query parameters. Dashboard statistics include submission count, widget counts, submissions over time, and geo breakdown.

All dashboard queries must include the authenticated tenant identifier.

## Error Format

Every JSON error response should use this shape:

```text
status
error
message
details
```

Validation details contain the field and issue. Responses must not expose database errors, credentials, provider responses, or stack traces.

## Idempotency

When `idempotencyKey` is present for a widget, the API:

1. Searches for the existing `(widgetId, idempotencyKey)`.
2. Returns the same result when the original is found.
3. Creates the submission once if no record exists.
4. Stores only validated data.

## Background and Side-Effect Contract

A confirmation email or webhook is secondary work. It must be queued or run through a failure-tolerant boundary after storage. Failure must be logged and must not change the successful submission response.

## Status Codes

| Condition | Status |
|---|---|
| Created | `201` |
| Successful read/update | `200` |
| Deleted | `204` |
| Preflight | `204` |
| Invalid input | `400` |
| Missing or invalid auth | `401` |
| Forbidden cross-tenant operation | `404` |
| Oversized payload | `413` |
| Rate limited | `429` |
| Unexpected server failure | `500` |
