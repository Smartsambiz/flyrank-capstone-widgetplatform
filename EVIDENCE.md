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
