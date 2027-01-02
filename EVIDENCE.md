# Authentication Evidence

## Automated Tests

Command:

```powershell
npm test
```

Result:

- 1 test file passed
- 6 tests passed
- Registration, login, invalid tokens, normalized email, duplicate email, and tenant mismatch are covered

## Live API

Registration/login can be verified with the local server:

```powershell
npm start
```

```powershell
$login = Invoke-RestMethod -Method Post `
  -Uri "http://localhost:3000/api/auth/login" `
  -ContentType "application/json" `
  -Body '{"email":"live-owner@example.com","password":"password123"}'

$headers = @{ Authorization = "Bearer $($login.accessToken)" }

Invoke-RestMethod -Method Get `
  -Uri "http://localhost:3000/api/auth/me" `
  -Headers $headers
```

Verified behavior:

- `/api/auth/me` returned the authenticated owner and tenant.
- `/api/tenant/check/not-this-tenant` returned `403 Forbidden`.
- Missing and malformed bearer tokens returned `401 Unauthorized`.

# Widget CRUD Evidence

## Automated Tests

Command:

```powershell
npm test
```

Result:

- 1 test file passed
- 11 tests passed
- Widget create, list, read, update, and delete covered
- Cross-tenant read, update, and delete covered
- Invalid widget fields and duplicate field names covered
- Missing authentication covered

## Live API

Verified behavior:

- Tenant A created a widget.
- The created widget included Tenant A's tenant ID.
- Tenant B could not read Tenant A's widget.
- Tenant B received `404 Not Found` instead of widget details.

# Widget Delivery Evidence

## Automated Tests

Command:

```powershell
npm test
```

Result:

- 1 test file passed
- 15 tests passed
- Embed snippet generation covered
- Public config and cache headers covered
- Cross-origin bundle and bundle cache headers covered
- Inactive and unknown widget config covered

## Live API and Customer Page

Verified behavior:

- `GET /widgets/widget.v1.js` returned `200`
- Bundle `Cache-Control` was `public, max-age=31536000, immutable`
- Bundle `Access-Control-Allow-Origin` was `*`
- Public config returned only the public widget fields
- The customer test page returned `200` on `http://localhost:3001`
- The API ran on `http://localhost:3000`, providing a second origin

# Public Submission Evidence

## Automated Tests

Command:

```powershell
npm test
```

Result:

- 1 test file passed
- 22 tests passed
- Valid submissions store successfully
- CORS preflight is handled
- Malformed and unknown fields return `400`
- Oversized payloads return `413`
- Honeypot submissions return `400`
- Idempotent submissions return one stored row
- Unknown widgets return `404`

# Abuse Protection Evidence

## Automated Test

The submission suite sends a three-request burst using a limit of two requests.

Verified behavior:

- Request 1 returned `201`
- Request 2 returned `201`
- Request 3 returned `429`
- The response used `Too Many Requests`
- A request after the test window returned `201` again
- 23 total tests passed

# Geo Fallback Evidence

## Automated Tests

Verified behavior:

- Provider A success stops the fallback chain
- Provider A failure falls back to provider B
- Provider B geo data is stored with the submission
- Both provider failures still return `201`
- The submission row is stored with `geo: null`
- Visitor IP is stored separately
- 27 total tests passed

# Safe Side-Effect Evidence

## Automated Tests

Verified behavior:

- A failing side effect retries three times
- Exhausted retries trigger a failure alert
- A submission still returns `201`
- The submission row remains stored after side-effect failure
- 29 total tests passed

# Owner Dashboard Evidence

## Automated Tests

Verified behavior:

- Tenant submissions are listed with pagination
- Widget and date filters are accepted
- One tenant submission can be read
- Another tenant receives `404` for a hidden submission
- Another tenant's list contains only its own rows
- Stats include totals, per-widget counts, daily counts, and country breakdown
- 32 total tests passed

## Live API

Verified behavior:

- A cross-origin submission with an idempotency key was stored.
- The API returned a submission ID with `status: "stored"`.
- The widget bundle now sends JSON submissions and a hidden honeypot field.

# Final Requirements Checklist

## Widget Management

- Authenticated widget CRUD: `POST`, `GET`, `PATCH`, and `DELETE /api/widgets` routes.
- Tenant isolation: automated cross-tenant read/update/delete tests.

## Widget Delivery

- Embed snippet: `GET /api/widgets/:id/embed`.
- Public config cache: `public, max-age=60`.
- Versioned bundle cache: `public, max-age=31536000, immutable`.
- Second origin: customer page on port `3001`, API on port `3000`.

## Public Submission

- CORS preflight and public POST: verified in Vitest.
- Malformed and oversized payloads: `400` and `413` coverage.
- Cross-origin valid submissions store safely.
- Idempotency prevents duplicate stored rows.

## Abuse Protection

- Per-IP and per-widget limiters.
- Burst test proves `429` and recovery after the configured window.
- Honeypot field blocks bot submissions.

## Enrichment and Side Effects

- Provider A -> Provider B -> null fallback chain.
- Provider failure cannot prevent submission storage.
- Side-effect retries and failure alert remain secondary to storage.

## Dashboard

- Paginated submission listing.
- Submission detail lookup.
- Total, per-widget, over-time, and geo stats.
- Cross-tenant dashboard isolation.

## Shared Requirements

- Layered architecture: HTTP, auth, widget, delivery, submission, dashboard, and database modules.
- Validation at HTTP boundaries.
- Asynchronous side-effect queue with retries and failure alerts.
- Prisma migrations and real persistent storage.
- Idempotency for public submission keys.
- Environment-only secrets.
- AI usage and changes documented in `BUILDLOG.md`.
