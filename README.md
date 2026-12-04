# Device Loan: Catalogue Service

The Catalogue Service of the Campus Device Loan Program (Cloud Native DevOps assignment).
It lists the kinds of device the campus can lend (brand, model, category) and, for signed-in users,
how many of each are available. It is one of several containers in the C4 Container diagram, and it is
deployed as its own Azure Function App.

## At a Glance

| | |
|---|---|
| C4 container | Catalogue Service, with the Catalogue DB |
| Technology | Azure Functions v4, Node.js 22, TypeScript, Cosmos DB for NoSQL (serverless) |
| Endpoints | `GET /api/devices` (public), `GET /api/availability` (Auth0 JWT, any role), `GET /api/health` (public) |
| Test deployment | https://deviceloan-test-gdm-func.azurewebsites.net |
| Region | Italy North |
| Tests | Automated unit and handler tests (Vitest), run on every push in CI |
| Delivery | GitHub Actions: build, test, deploy to Test on every push to `main`, then smoke test |
| Sibling repositories | [`device-loan-loans`](https://github.com/cstriker421/device-loan-loans) (Loan Service). Web app and notification repositories are planned |
| Status | Built, tested and automatically deployed to Test. Availability counts need the Loan Service client (see Status) |

## Try it

The public endpoints need no credentials:

```bash
curl -i https://deviceloan-test-gdm-func.azurewebsites.net/api/devices
curl -i https://deviceloan-test-gdm-func.azurewebsites.net/api/health
```

`/api/devices` returns a `200` and a JSON array of eight device models, sorted by brand and then model.
The first call after a quiet period can take a few seconds while the app starts.

Availability needs an Auth0 access token for this API:

```bash
curl -i https://deviceloan-test-gdm-func.azurewebsites.net/api/availability
# 401 {"error":{"code":"unauthorized","message":"A bearer token is required."}}

curl -i -H "Authorization: Bearer $TOKEN" https://deviceloan-test-gdm-func.azurewebsites.net/api/availability
# 200 {"availability":{"dm-001":null,"dm-002":null, ...}}
```

A count of `null` means "unknown": the Loan Service could not be asked or did not answer in time. Until the
Loan Service client is connected, every count is `null`.

## API

| Endpoint | Auth | Responses |
|---|---|---|
| `GET /api/devices` | none | `200` array of device models. `500` `internal_error` with a safe message |
| `GET /api/availability` | `Authorization: Bearer <Auth0 access token>`, student or staff | `200` `{ "availability": { "<modelId>": <count or null> } }`. `401` no token or invalid token. `500` `internal_error` |
| `GET /api/health` | none | `200` `{"status":"ok","service":"catalogue-service"}`. Used as the smoke test after each deployment |

## Authentication

Tokens are issued by Auth0 and validated here against the tenant's public signing keys (JWKS), so the
service holds no secret for it.

- A token is accepted only if its signature, issuer, audience and expiry are valid (RS256 only).
- The caller's roles come from the namespaced claim `<audience>/roles`, added to the access token by an
  Auth0 Post-Login Action. Known roles are `student` and `staff`.
- The token's `sub` is the user id used in logs. Email addresses are never logged, and neither are tokens.
- `src/auth/auth.ts` also provides `requireRole`, which answers `403` for a wrong role. The Loan Service uses it.
- The signing keys are downloaded once with a 10 second timeout, cached for 10 minutes, and reloaded when a token
  uses an unknown key id (key rotation). If a refresh fails, the cached keys keep being used.

## How the Code is Organised

The code follows ports and adapters. Dependencies point inwards, and only `config` knows which adapter is used.

| Folder | Layer | What is in it |
|---|---|---|
| `src/domain` | Domain | `DeviceModel` and its validation (`device-model.ts`), and the `DeviceModelRepo` port. No I/O, no Azure imports |
| `src/app` | Application | `listDeviceModels`, and `getAvailability`, which asks a `LoanClient` port for counts with a timeout and an "unknown" fallback |
| `src/auth` | Authentication | Token validation (`auth.ts`) and the cached key loader (`jwks.ts`) |
| `src/infra` | Infrastructure | Cosmos DB adapter for the repository port, with a separate stored-document type |
| `src/http` | HTTP edge | `availability-handler.ts` maps outcomes to status codes and log lines. Kept outside `src/functions` so it can be tested |
| `src/config` | Composition root | `appServices.ts` builds the repository, authenticator and availability service lazily from environment variables |
| `src/functions` | Entry points | `list-devices-http.ts`, `availability-http.ts`, `health-http.ts` |
| `src/seed` | Tooling | Seed data (8 models) and `seed.ts`, safe to run more than once |

Design choices worth knowing:

- Functional style: factories validate input, and return frozen objects.
- The composition root has no default settings. A missing variable fails with an error naming it, never its value.
- Anything read from the database is re-validated through the domain factory.
- Availability degrades instead of failing: if the Loan Service is slow or down, the caller still gets a `200` with `null` counts.

## Configuration

All settings come from environment variables (see `local.settings.json` locally and the Function App
settings in Azure). Nothing secret is committed.

| Variable | Meaning |
|---|---|
| `COSMOS_ENDPOINT` | Cosmos account endpoint, for example `https://<account>.documents.azure.com:443/` |
| `COSMOS_DATABASE_ID` | Database name, `catalogue-db` |
| `COSMOS_CONTAINER_ID` | Container name, `device-models` (partition key `/id`) |
| `COSMOS_KEY` | Optional. Account key for local development, held in the shell, never in a file. **Not set in Azure**: the Function App's managed identity (Cosmos *Data Reader* role) is used instead |
| `AUTH0_DOMAIN` | Tenant host only, for example `dev-xxxx.us.auth0.com` (no `https://`) |
| `AUTH0_AUDIENCE` | The Auth0 API identifier. The roles claim name is derived from it as `<audience>/roles` |

## Run it Locally

Requires Node.js 22, Azure Functions Core Tools v4, and a Cosmos DB account.

```bash
npm ci
# local.settings.json (git-ignored) must contain the non-secret values above, including AUTH0_DOMAIN and AUTH0_AUDIENCE
export COSMOS_KEY="<account key>"
npm run seed        # creates the 8 sample device models
npm start           # http://localhost:7071/api/devices
```

## Tests

```bash
npm test               # runs all unit and handler tests once (Vitest)
npm run test:coverage  # the same, with a coverage table
```

The tests need no network, database or Auth0 account. Token tests sign their own JWTs with a locally generated key.

| Area | What is checked |
|---|---|
| Domain | Every validation rule of `DeviceModel`, length limits, trimming, immutability |
| Authentication | Valid token, missing or malformed header, wrong audience, wrong issuer, expired, wrong signing key, missing subject, unknown roles ignored, `403` for a wrong role, token never in an error message |
| Key loading | Downloaded once and cached, one download shared by simultaneous calls, reload on key rotation with a cooldown, stale keys kept if a refresh fails, timeout, non-200 response |
| Availability | Counts returned, caller token forwarded, missing model reported as unknown, fallback when Loan fails or times out |
| HTTP edge | `401` with a `WWW-Authenticate` header, `200` for both roles with real token verification, degraded response, safe `500`, token never logged |

## Observability

Every request writes **one structured JSON log line**, so each stays a single row in Log Analytics:

| Event | Level | When |
|---|---|---|
| `repo.created` | info | Once per instance: which Cosmos host, database and container it uses (never the key) |
| `devices.list.ok` | info | Success, with `count` and `durationMs` |
| `devices.list.empty` | warning | Success but nothing stored (usually "not seeded") |
| `devices.list.failed` | error | Failure, with error name, message and top of the stack. The caller only gets a generic 500 |
| `availability.ok` | info | Availability returned, with `userId` and `durationMs` |
| `availability.degraded` | warning | Returned with unknown counts because the Loan Service failed or timed out, with the `reason` |
| `availability.failed` | error | Unexpected failure. The caller only gets a generic 500 |
| `auth.rejected` | warning | A request was refused: `status`, a short `reason` code (for example `missing_token`, `ERR_JWT_EXPIRED`, `TimeoutError`) and `durationMs`. Never the token |

The test environment sends logs and Application Insights telemetry to the Log Analytics workspace
`deviceloan-test-gdm-law`. Example query:

```kql
AppTraces
| where TimeGenerated > ago(1h) and Message startswith "{"
| extend e = parse_json(Message)
| project TimeGenerated, Event = tostring(e.event), Reason = tostring(e.reason), DurationMs = toint(e.durationMs)
```

## Environments and deployment

| Environment | Where | Database |
|---|---|---|
| dev | Runs on the developer's machine | `deviceloan-dev-gdm-cosmos` / `catalogue-db` |
| test | Function App `deviceloan-test-gdm-func` in `deviceloan-test-gdm-rg` | `deviceloan-test-gdm-cosmos` / `catalogue-db` |

`.github/workflows/build.yml` runs on every push and pull request:

1. **Build and test:** install, build, run the tests with coverage, then package the exact build as a zip.
2. **Deploy to Test** (only on a push to `main`, only after step 1 passes): signs in to Azure with GitHub OIDC, deploys the zip to the Function App, then smoke tests the live app: `/api/health` must answer `200`, and `/api/availability` without a token must answer `401`.

There is no stored Azure password. The workflow signs in as a user-assigned managed identity
(`deviceloan-test-gdm-deploy-id`) whose federated credential trusts only this repository's `main` branch, and which
may deploy to this one Function App. The three IDs in the repository secrets (client, tenant, subscription) only
identify it. The deployed app reads Cosmos with its own managed identity, so it holds no database key either.

## Status

- Built and verified: domain, ports, Cosmos adapter, use cases, `GET /api/devices`, JWT validation with roles, `GET /api/availability`, `GET /api/health`, seed script, structured logging, automated tests in CI, automatic deployment to Test with smoke tests, managed identity for Cosmos.
- **Not yet done:** the HTTP client for the Loan Service (availability counts are `null` until it exists), `/ready` endpoint, correlation IDs, gated Staging, enforcing HTTPS-only on the test app, Infrastructure as Code (Bicep).
