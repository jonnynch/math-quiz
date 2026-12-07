# Math Quiz cloud backup API

Cloudflare Worker (`math-quiz-api`) + D1 (`math-quiz-profiles`). The frontend (`public/cloud.js`) uses it for automatic upload and for parent-confirmed download of other devices' updates (two-way sync using the endpoints below unchanged: `GET /version` for change detection, `GET /profiles/:id` to restore, `PUT` with `baseVersion` for conflict-safe uploads); `localStorage` stays the source of truth. No API or D1 change is needed for sync. This Worker is deployed separately from the static app: deploying or merging the frontend does not deploy it.

## Endpoints (`/api/v1`)

Every route except registration needs `Authorization: Bearer <device key>`. The device is always derived from the key.

| Method & path | Purpose |
|---|---|
| `POST /devices` | Register. Returns `{ deviceId, deviceKey }`; the key is shown once and only its SHA-256 is stored. |
| `GET /version` | `{ dataVersion, profiles: [{ id, version, updatedAt }] }` for cheap change checks. |
| `GET /profiles` | All profiles with `version`, `updatedAt`, `schema` and `dataVersion`. |
| `GET /profiles/:id` | One profile (`{ version, updatedAt, schema, profile }`). |
| `PUT /profiles/:id` | Save a **complete** profile: `{ baseVersion, schema, profile }` (`profile` = the `store.js` profile shape). `baseVersion` 0 creates; otherwise it must equal the stored version. Success: `{ id, version, updatedAt, dataVersion }`. Stale base: `409 { error: "version_conflict", currentVersion }`. |

Limits: 1 MB body, 20 profiles per device. Rate limits: 10 registrations/hour/IP, 20 failed key checks/15 min/IP (then 429 for that IP), 120 requests/min/device. Browser requests must come from an `APP_ORIGIN` entry (comma-separated list, exact match); other origins get 403. CORS is not authentication.

Not included yet: profile deletion, app settings (`settings.rewards` etc.), key revocation endpoint (`devices.revoked_at` is checked), merging; the frontend must handle 409 by reloading and merging.

## Deployment

Required Cloudflare values:
- **Account ID**: Cloudflare dashboard > Workers & Pages (right sidebar).
- **D1 database ID** of the existing `math-quiz-profiles`: dashboard > D1. Put it in `api/wrangler.jsonc` (`database_id`, replacing `REPLACE_WITH_D1_DATABASE_ID`). It is not a secret.
- **API token** with Workers Scripts: Edit and D1: Edit on that account.

GitHub secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.

`APP_ORIGIN` is set in `api/wrangler.jsonc` as a comma-separated list: production `https://math.jonchngau.workers.dev` and beta `https://math-beta-math.jonchngau.workers.dev`; a deploy overwrites a dashboard value with the same name. Only these origins are allowed, so other frontend preview URLs cannot call the API.

Commands (from the repo root):

```
npx wrangler d1 migrations apply math-quiz-profiles --remote --config api/wrangler.jsonc
npx wrangler deploy --config api/wrangler.jsonc
```

Or run the manual **Deploy API** workflow (Actions tab, `main` only): it runs `npm run test:api`, applies migrations, then deploys. Add new schema changes as new files in `api/migrations/` (never edit applied ones).
