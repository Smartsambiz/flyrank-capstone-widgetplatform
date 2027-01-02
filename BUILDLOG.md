# AI Build Log

## Where AI Helped

AI assistance was used to:

- Structure the Node.js and Express project.
- Draft the API, data, and security contracts.
- Create Prisma models and SQLite migrations.
- Implement validation and error handling.
- Add deterministic Vitest and Supertest coverage.
- Draft repository evidence and documentation.

## What Required Manual Verification

I verified or changed the following:

- Confirmed Node, npm, Git, and Docker installations.
- Created and pushed the public GitHub repository.
- Added the local `.env` secret and confirmed it remained uncommitted.
- Fixed the live JWT secret configuration and reran registration/login.
- Added the SQLite adapter and generated Prisma models.
- Retried live API requests after command-level parameter mistakes.
- Stopped background servers after verification.
- Reviewed test failures before accepting implementation changes.

## AI Limitations and Corrections

- AI initially used mismatched Prisma 7 and Prisma 8 packages; this was corrected to the same compatible Prisma 7 version.
- AI created helper folders during Prisma initialization; these were removed and added to `.gitignore`.
- AI initially omitted required SQLite tables in the test setup; these were added before dashboard and submission tests.
- Live registration initially failed when `JWT_SECRET` was missing; the server was stopped and restarted after the local environment was configured.
- PowerShell initially used an unsupported `-Origin` argument; the request was reran with an `Origin` HTTP header.
- Several rate-limit, widget, geo, side-effect, and dashboard boundaries were verified with injected deterministic test behavior.

## Ownership Statement

I can explain the authentication flow, tenant filtering, validation, caching, rate limits, geo fallback, side effects, and dashboard aggregation. AI-generated code was reviewed and tested rather than accepted without verification.
