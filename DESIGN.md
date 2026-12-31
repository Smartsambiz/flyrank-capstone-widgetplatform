# Embeddable Widget Platform - Design

## Problem

The platform lets authenticated widget owners create signup forms, contact forms, and call-to-action widgets, obtain a one-line embed script, and view public submissions. Visitor submissions must be validated, protected from abuse, enriched when possible, stored, and made visible only to the owning tenant.

## Data Model

- **Tenant**: a customer account; owns users, widgets, and submissions.
- **User**: an authenticated owner associated with one tenant.
- **Widget**: belongs to a tenant and contains a type, title, description, fields, button text, display options, and active status.
- **Submission**: belongs to a widget and tenant; contains validated form values, visitor IP, optional geo data, status, and timestamps.

All widget and submission reads and writes must include the tenant identifier.

## Architecture

```text
Widget Owner
  -> Authenticated Express API
  -> PostgreSQL

Customer Website
  -> widget.js
  -> Public config endpoint
  -> Rendered widget

Website Visitor
  -> Public submissions endpoint
  -> Validation -> Rate limit -> Spam check
  -> Geo provider A -> Geo provider B -> fallback
  -> PostgreSQL
  -> Email/webhook side effect
```

## API Groups

- **Widget management**: authenticated CRUD operations for widgets.
- **Widget delivery**: public script and configuration endpoints with cache headers.
- **Submissions**: public, cross-origin submission creation with CORS and preflight support.
- **Dashboard**: authenticated submission listings and aggregate statistics.

## Request Flow

1. The owner creates or updates a widget.
2. The API returns an embed snippet containing the widget identifier.
3. The customer page loads the versioned JavaScript bundle.
4. The bundle fetches the public widget configuration.
5. The visitor submits the rendered form.
6. The API validates input, applies abuse controls, attempts geo enrichment, stores the submission, and triggers a harmless side effect.

## Security and Resilience

- Use bearer-token authentication for owner APIs.
- Reject missing or invalid authentication with `401`.
- Enforce tenant isolation in every owner query.
- Use restrictive CORS for owner routes and explicit public CORS for widget and submission routes.
- Reject malformed, missing, or oversized input with JSON `4xx` responses.
- Apply IP and widget rate limits and return `429` when exceeded.
- Reject or silently discard submissions with a filled honeypot field.
- Try geo provider A, then provider B, then store without geo data.
- Run email or webhook delivery as a non-blocking, failure-tolerant side effect.
- Store secrets only in environment variables.

## Explicit Non-Goals

- No paid hosting, CDN, domain, database, geo API, or email service.
- No production form-builder interface or complex drag-and-drop editor.
- No real-time dashboard in the core implementation.
- No production bot challenge or distributed infrastructure.
- No local customer dashboard UI beyond API and minimal test pages.
