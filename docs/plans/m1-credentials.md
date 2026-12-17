# M1 T1.4 — Encrypted provider credential add, test, and delete path

## Goal

Add the server-side credential lifecycle for M1. Each account can store one provider credential per provider, list safe metadata, test the credential against a configured provider endpoint, and delete the credential.

## Non-goals

- Provider chat streaming, Pi SDK session wiring, and model calls (T1.5).
- Settings UI and onboarding credential screens (T1.11, pulled forward from T3.4).
- Credential key rotation, last-used tracking, and lifecycle hardening (T3.1).
- Shared instance-wide provider keys.
- Live provider calls in the default test suite.

## Acceptance criteria

- `POST /api/providers/credentials` stores a credential encrypted with AES-256-GCM.
- The API accepts one credential record per account per provider and replaces the record on a second add.
- `GET /api/providers/credentials` returns metadata only: id, provider, last four characters, algorithm, key version, created time, and last-used time.
- `POST /api/providers/credentials/:id/test` decrypts the account credential and tests it with the configured provider base URL. It fails clearly when the provider is not configured, rejects the credential, or cannot be reached.
- `DELETE /api/providers/credentials/:id` removes the account credential.
- All credential routes require a valid session. Mutating routes require a trusted `Origin` header.
- Cross-account list, test, and delete requests cannot access another account's credential. Cross-account test and delete requests return `403`.
- A database dump, audit event, error response, and log contain no plaintext credential.
- `pnpm check` passes.

## Files and interfaces

- `packages/shared/src/index.ts` — credential request, metadata, list, test, and delete schemas.
- `apps/api/src/config.ts` — `CredentialConfig` and `loadCredentialConfig` for the master key, key version, and provider base URLs.
- `apps/api/src/credential-crypto.ts` — AES-256-GCM encrypt and decrypt helpers with per-record AAD.
- `apps/api/src/provider-test.ts` — configurable provider credential test transport.
- `apps/api/src/credentials.ts` — credential routes, metadata mapping, audit events, and origin/session checks.
- `apps/api/src/app.ts` — credential route registration.
- `apps/api/src/index.ts` — load credential config and pass it to the app.
- `apps/api/src/test/support.ts` — credential config in the shared test harness.
- `apps/api/src/credential-crypto.test.ts` — crypto round-trip, tamper, AAD, and key checks.
- `apps/api/src/credentials.test.ts` — API, session, origin, isolation, provider test, and leak tests.
- `apps/web/playwright.config.ts` — test master key for the API web server during e2e.
- `deploy/.env.example`, `deploy/docker-compose.yml`, `README.md`, `docs/deployment.md` — new environment values.

## API contracts

- `GET /api/providers/credentials` — `200 { credentials: ProviderCredentialMetadata[] }`, `401` without a session.
- `POST /api/providers/credentials` — body `{ provider, apiKey }`; `201` on add, `200` on replace; returns metadata.
- `POST /api/providers/credentials/:id/test` — `200 { ok: true, provider, lastFour, testedAt }`; `400` invalid credential; `403` other account; `404` missing; `502` provider failure; `503` provider test not configured.
- `DELETE /api/providers/credentials/:id` — `200 { ok: true }`; `403` other account; `404` missing.

Rules:

- Validate the body and path ID with Zod.
- Return `403` for another account's credential and `403` for an untrusted or missing origin on mutating routes.
- Store `ciphertext` as base64 of the 16-byte GCM tag followed by the encrypted value. Store `nonce` as base64.
- Bind ciphertext to `userId` and `provider` with AES-GCM AAD.
- Use `algorithm = "aes-256-gcm"` and `keyVersion` from configuration.
- Write audit events for credential add, replace, and delete. Audit metadata includes the provider only.

## Environment

- `CREDENTIAL_MASTER_KEY` — required. Base64-encoded 32-byte key. Generate with `openssl rand -base64 32`.
- `CREDENTIAL_KEY_VERSION` — optional positive integer, default `1`.
- `PROVIDER_BASE_URLS` — optional JSON object that maps provider names to base URLs. The credential test path requests `<baseUrl>/models` with a Bearer token. Tests use a local mock HTTP server.

## Tests

- Crypto round-trip restores the original secret.
- Two encryptions of the same secret use different nonces and ciphertexts.
- A changed ciphertext, nonce, AAD, key, key version, or algorithm fails authentication.
- Config rejects a missing or malformed master key and malformed provider base URL map.
- Add stores encrypted data and returns metadata without the secret.
- A second add replaces the same provider record.
- List returns only the current account records.
- Test calls the mock provider with the decrypted credential and returns success.
- Provider test failure cases return clear errors without the credential.
- Cross-account list, test, and delete attempts fail and return `403` where a resource ID is addressed.
- Missing and untrusted origins fail mutating routes with `403`.
- Unauthenticated requests return `401`.
- Database rows, raw SQLite file, audit rows, and logs contain no plaintext secret.

## Check

Run under Node 24:

```bash
pnpm check
```

Run focused tests while working:

```bash
pnpm --filter @refrisson/api test
pnpm --filter @refrisson/api typecheck
```
