# 0008 — Deployment origin and passkey RP ID

- **Status:** accepted (2026-12-25)
- **Context:** Passkeys bind to a stable HTTPS hostname, and the app runs on operator-controlled hosts behind reverse proxies, private overlay networks, or local TLS terminators. The repository must not hardcode one deployment hostname, identity provider, or network. Local development needs a separate loopback origin.
- **Decision:**
  - Configure the public browser origin with `APP_ORIGIN`. It must contain the exact scheme, host, and optional port with no path. Production uses HTTPS. Use a domain name, not an IP address, so WebAuthn works. `http://localhost:3000` and `http://localhost:5173` are allowed for local development.
  - Configure `PASSKEY_RP_ID` to the deployment hostname or a parent domain of it. It defaults to the `APP_ORIGIN` hostname when unset. Keep it stable after passkeys are registered.
  - Configure `AUTH_TRUSTED_ORIGINS` with any exact additional browser origins. Better Auth origin checks stay enabled in every environment.
  - Set cookie security from the `APP_ORIGIN` scheme. HTTPS origins use secure cookies. Keep session cookies `HttpOnly`, `SameSite=Lax`, and path `/`.
  - Trust forwarded headers only when configured. Set `AUTH_TRUSTED_PROXY_HEADERS=true` only for a trusted proxy that supplies `X-Forwarded-Proto` and client IP headers. Configure `AUTH_TRUSTED_PROXIES` for a multi-hop `X-Forwarded-For` chain. Do not trust client-supplied headers without a trusted proxy.
  - Serve the built PWA and the API from one origin on port 3000. Bind the container port to `127.0.0.1` by default and put HTTPS in front. Keep SQLite and vaults on local disk.
  - Tests and local development use loopback origins. An alternative HTTPS deployment such as a Tailnet origin sets the same configuration variables and is not committed as a repository default.
- **Consequences:**
  - An operator chooses the stable HTTPS hostname and passkey RP ID. This remains a deployment choice, not a repository default.
  - Changing `APP_ORIGIN` or `PASSKEY_RP_ID` after passkey registration invalidates existing passkeys and needs a new enrollment flow.
  - A reverse proxy must forward the exact origin and set trusted headers correctly. Misconfigured origins fail CSRF checks with `403`.
  - IP-address origins cannot use passkeys. Use them only for local tests that do not exercise WebAuthn.
  - Real-device passkey sign-in over HTTPS remains an S3 and M5 exit check in `docs/pwa-checklist.md`.
- **Date and approval:** 2026-12-25, recorded during T5.8 from the accepted auth and deployment implementation.
