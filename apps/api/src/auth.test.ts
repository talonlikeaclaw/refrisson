import { stat } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { loadAuthConfig } from "./config.js";
import {
  auditEvents,
  invites,
  passkeys,
  recoveryAttempts,
  recoveryCodes,
  users,
} from "./db/schema.js";
import { createInvite, resolveInvite } from "./invites.js";
import {
  authRequest,
  cleanupHarnesses,
  createHarness,
  createVirtualAuthenticator,
  type Harness,
  mergeCookies,
  type PasskeyRegistrationOptions,
  registerTestAccount,
  registrationResponse,
  signInWithPasskey,
  TEST_ORIGIN,
  TEST_SECRET,
} from "./test/support.js";

afterEach(cleanupHarnesses);

describe("auth configuration", () => {
  it("derives origin, RP ID, secure cookies, and trusted origins", () => {
    const config = loadAuthConfig({
      APP_ORIGIN: "https://assistant.example.test/",
      BETTER_AUTH_SECRET: TEST_SECRET,
      APP_NAME: "Home Assistant",
      AUTH_TRUSTED_ORIGINS: "https://other.example.test, https://assistant.example.test",
    });
    expect(config.baseURL).toBe("https://assistant.example.test");
    expect(config.rpID).toBe("assistant.example.test");
    expect(config.appName).toBe("Home Assistant");
    expect(config.rpName).toBe("Home Assistant");
    expect(config.trustedOrigins).toEqual([
      "https://assistant.example.test",
      "https://other.example.test",
    ]);
    expect(config.useSecureCookies).toBe(true);
  });

  it("parses client IP headers and trusted proxies", () => {
    const config = loadAuthConfig({
      APP_ORIGIN: TEST_ORIGIN,
      BETTER_AUTH_SECRET: TEST_SECRET,
      AUTH_IP_ADDRESS_HEADERS: "x-forwarded-for, x-real-ip",
      AUTH_TRUSTED_PROXIES: "127.0.0.1, 10.0.0.0/8",
    });
    expect(config.ipAddressHeaders).toEqual(["x-forwarded-for", "x-real-ip"]);
    expect(config.trustedProxies).toEqual(["127.0.0.1", "10.0.0.0/8"]);
  });

  it("requires a production origin and a strong secret", () => {
    expect(() =>
      loadAuthConfig({ NODE_ENV: "production", BETTER_AUTH_SECRET: TEST_SECRET }),
    ).toThrow("APP_ORIGIN");
    expect(() =>
      loadAuthConfig({
        NODE_ENV: "production",
        APP_ORIGIN: TEST_ORIGIN,
        BETTER_AUTH_SECRET: "short",
      }),
    ).toThrow("BETTER_AUTH_SECRET");
  });

  it("rejects IP addresses as passkey RP IDs", () => {
    for (const origin of ["http://127.0.0.1:3000", "http://[::1]:3000"]) {
      expect(() =>
        loadAuthConfig({
          APP_ORIGIN: origin,
          BETTER_AUTH_SECRET: TEST_SECRET,
        }),
      ).toThrow(
        "PASSKEY_RP_ID must be a domain name, not an IP address; use localhost for local development",
      );
    }
    expect(
      loadAuthConfig({
        APP_ORIGIN: "http://localhost:3000",
        BETTER_AUTH_SECRET: TEST_SECRET,
      }).rpID,
    ).toBe("localhost");
  });
});

describe("invites", () => {
  it("creates a signed single-use invite that expires and rejects tampering", async () => {
    const center = await createHarness();
    const clock = center.clock;
    const invite = await createInvite(center.db.db, center.config.secret, {
      email: "Person@Example.test",
      name: "Person",
      now: clock.now,
      expiresInSeconds: 60,
    });

    const valid = await resolveInvite(center.db.db, center.config.secret, invite.token, clock.now);
    expect(valid).toEqual({ id: expect.any(String), email: "person@example.test", name: "Person" });
    expect(
      await resolveInvite(center.db.db, center.config.secret, `${invite.token}x`, clock.now),
    ).toBeNull();

    clock.now = new Date(clock.now.getTime() + 61_000);
    expect(
      await resolveInvite(center.db.db, center.config.secret, invite.token, clock.now),
    ).toBeNull();

    const rows = await center.db.db.select().from(invites);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).not.toBe(invite.token);
  });
});

describe("passkey onboarding and sessions", () => {
  it("does not create an account or session from an invite link alone", async () => {
    const center = await createHarness();
    const invite = await createInvite(center.db.db, center.config.secret, {
      email: "person@example.test",
      name: "Person",
      now: center.clock.now,
    });

    const optionsResponse = await authRequest(
      center.app,
      `/passkey/generate-register-options?context=${encodeURIComponent(invite.token)}`,
    );
    expect(optionsResponse.status).toBe(200);
    const options = (await optionsResponse.json()) as PasskeyRegistrationOptions;
    expect(options.rp.id).toBe("refrisson.test");
    expect(options.authenticatorSelection?.userVerification).toBe("required");
    expect(options.authenticatorSelection?.residentKey).toBe("required");

    const sessionResponse = await authRequest(center.app, "/get-session", {
      cookie: mergeCookies(undefined, optionsResponse),
    });
    expect(await sessionResponse.json()).toBeNull();
    expect(await center.db.db.select().from(users)).toHaveLength(0);
  });

  it("rejects passkey registration without a valid invite", async () => {
    const center = await createHarness();
    const response = await authRequest(
      center.app,
      "/passkey/generate-register-options?context=not-a-valid-invite",
    );
    expect(response.status).toBe(400);
    expect(await center.db.db.select().from(users)).toHaveLength(0);
  });

  it("registers a passkey, creates a session, consumes the invite, and provisions the vault", async () => {
    const center = await createHarness();
    const invite = await createInvite(center.db.db, center.config.secret, {
      email: "person@example.test",
      name: "Person",
      now: center.clock.now,
    });
    const authenticator = createVirtualAuthenticator();

    const optionsResponse = await authRequest(
      center.app,
      `/passkey/generate-register-options?context=${encodeURIComponent(invite.token)}`,
    );
    expect(optionsResponse.status).toBe(200);
    const options = (await optionsResponse.json()) as PasskeyRegistrationOptions;
    const challengeCookie = mergeCookies(undefined, optionsResponse);
    const registration = registrationResponse(authenticator, options);

    const verifyResponse = await authRequest(center.app, "/passkey/verify-registration", {
      method: "POST",
      cookie: challengeCookie,
      body: { response: registration, name: "Laptop passkey" },
    });
    expect(verifyResponse.status).toBe(200);
    const verifyBody = (await verifyResponse.json()) as {
      user: { id: string; email: string; name: string };
    };
    expect(verifyBody.user.email).toBe("person@example.test");
    expect(verifyBody.user.name).toBe("Person");

    const setCookies = verifyResponse.headers.getSetCookie();
    expect(
      setCookies.some(
        (cookie) =>
          cookie.includes("HttpOnly") &&
          cookie.includes("Secure") &&
          cookie.includes("SameSite=Lax") &&
          cookie.includes("Path=/"),
      ),
    ).toBe(true);

    const inviteRows = await center.db.db.select().from(invites).where(eq(invites.id, invite.id));
    expect(inviteRows[0]?.usedAt).toBeInstanceOf(Date);
    expect(inviteRows[0]?.usedByUserId).toBe(verifyBody.user.id);
    expect(await center.db.db.select().from(passkeys)).toHaveLength(1);
    expect((await stat(path.join(center.vaultRoot, verifyBody.user.id))).isDirectory()).toBe(true);
    const audits = await center.db.db.select().from(auditEvents);
    expect(audits.some((event) => event.action === "auth.signin")).toBe(true);

    const sessionCookie = mergeCookies(undefined, verifyResponse);
    const sessionResponse = await authRequest(center.app, "/get-session", {
      cookie: sessionCookie,
    });
    expect((await sessionResponse.json()) as { user: { id: string } }).toMatchObject({
      user: { id: verifyBody.user.id },
    });
  });

  it("adds a passkey to a signed-in account without an invite", async () => {
    const center = await createHarness();
    const account = await registerTestAccount(center, {
      email: "person@example.test",
      name: "Person",
    });
    const secondAuthenticator = createVirtualAuthenticator();

    const optionsResponse = await authRequest(center.app, "/passkey/generate-register-options", {
      cookie: account.cookie,
    });
    expect(optionsResponse.status).toBe(200);
    const options = (await optionsResponse.json()) as PasskeyRegistrationOptions;
    const verifyResponse = await authRequest(center.app, "/passkey/verify-registration", {
      method: "POST",
      cookie: mergeCookies(account.cookie, optionsResponse),
      body: {
        response: registrationResponse(secondAuthenticator, options),
        name: "Phone passkey",
      },
    });
    expect(verifyResponse.status).toBe(200);
    expect(await center.db.db.select().from(passkeys)).toHaveLength(2);

    const listResponse = await authRequest(center.app, "/passkey/list-user-passkeys", {
      cookie: account.cookie,
    });
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as Array<{ id: string; name?: string }>;
    expect(listed).toHaveLength(2);
    expect(listed.some((passkey) => passkey.name === "Phone passkey")).toBe(true);

    const sessionsResponse = await authRequest(center.app, "/list-sessions", {
      cookie: account.cookie,
    });
    const sessions = (await sessionsResponse.json()) as Array<{ token: string }>;
    expect(sessions).toHaveLength(1);
  });

  it("signs in with a passkey and manages sessions with revoke and sign out", async () => {
    const center = await createHarness();
    const invite = await createInvite(center.db.db, center.config.secret, {
      email: "person@example.test",
      name: "Person",
      now: center.clock.now,
    });
    const authenticator = createVirtualAuthenticator();

    const registerOptionsResponse = await authRequest(
      center.app,
      `/passkey/generate-register-options?context=${encodeURIComponent(invite.token)}`,
    );
    const registerOptions = (await registerOptionsResponse.json()) as PasskeyRegistrationOptions;
    const registerResponse = await authRequest(center.app, "/passkey/verify-registration", {
      method: "POST",
      cookie: mergeCookies(undefined, registerOptionsResponse),
      body: {
        response: registrationResponse(authenticator, registerOptions),
      },
    });
    expect(registerResponse.status).toBe(200);
    const firstSessionCookie = mergeCookies(undefined, registerResponse);
    const initialListResponse = await authRequest(center.app, "/list-sessions", {
      cookie: firstSessionCookie,
    });
    const initialSessions = (await initialListResponse.json()) as { token: string }[];
    const firstToken = initialSessions[0]?.token;
    expect(firstToken).toBeTruthy();

    const secondSessionCookie = await signInWithPasskey(center, authenticator);

    const listResponse = await authRequest(center.app, "/list-sessions", {
      cookie: firstSessionCookie,
    });
    expect(listResponse.status).toBe(200);
    const sessionsList = (await listResponse.json()) as { token: string }[];
    expect(sessionsList.length).toBeGreaterThanOrEqual(2);

    const secondToken = sessionsList.find((session) => session.token !== firstToken)?.token;
    expect(secondToken).toBeTruthy();

    const revokeResponse = await authRequest(center.app, "/revoke-session", {
      method: "POST",
      cookie: firstSessionCookie,
      body: { token: secondToken },
    });
    expect(revokeResponse.status).toBe(200);
    expect(await revokeResponse.json()).toEqual({ status: true });

    const revokedSession = await authRequest(center.app, "/get-session", {
      cookie: secondSessionCookie,
    });
    expect(await revokedSession.json()).toBeNull();

    const thirdSessionCookie = await signInWithPasskey(center, authenticator);
    const revokeOthersResponse = await authRequest(center.app, "/revoke-other-sessions", {
      method: "POST",
      cookie: firstSessionCookie,
      body: {},
    });
    expect(revokeOthersResponse.status).toBe(200);
    expect(await revokeOthersResponse.json()).toEqual({ status: true });
    const revokedOtherSession = await authRequest(center.app, "/get-session", {
      cookie: thirdSessionCookie,
    });
    expect(await revokedOtherSession.json()).toBeNull();
    const keptSession = await authRequest(center.app, "/get-session", {
      cookie: firstSessionCookie,
    });
    expect(await keptSession.json()).not.toBeNull();

    const fourthSessionCookie = await signInWithPasskey(center, authenticator);
    const revokeAllResponse = await authRequest(center.app, "/revoke-sessions", {
      method: "POST",
      cookie: firstSessionCookie,
      body: {},
    });
    expect(revokeAllResponse.status).toBe(200);
    expect(await revokeAllResponse.json()).toEqual({ status: true });
    for (const cookie of [firstSessionCookie, fourthSessionCookie]) {
      const revoked = await authRequest(center.app, "/get-session", { cookie });
      expect(await revoked.json()).toBeNull();
    }

    const fifthSessionCookie = await signInWithPasskey(center, authenticator);
    const signOutResponse = await authRequest(center.app, "/sign-out", {
      method: "POST",
      cookie: fifthSessionCookie,
      body: {},
    });
    expect(signOutResponse.status).toBe(200);
    const signedOutSession = await authRequest(center.app, "/get-session", {
      cookie: fifthSessionCookie,
    });
    expect(await signedOutSession.json()).toBeNull();
  });
});

describe("recovery codes", () => {
  async function registerUser(center: Harness) {
    return registerTestAccount(center, { email: "person@example.test", name: "Person" });
  }

  it("generates hashed one-time codes, signs in once, and rejects reuse", async () => {
    const center = await createHarness();
    const { cookie, email } = await registerUser(center);

    const generateResponse = await authRequest(center.app, "/recovery-codes/generate", {
      method: "POST",
      cookie,
      body: {},
    });
    expect(generateResponse.status).toBe(200);
    const generated = (await generateResponse.json()) as {
      codes: string[];
      remainingCodes: number;
    };
    expect(generated.codes).toHaveLength(10);
    expect(generated.remainingCodes).toBe(10);
    const generatedAudits = await center.db.db.select().from(auditEvents);
    expect(generatedAudits.some((event) => event.action === "recovery.generated")).toBe(true);

    const stored = await center.db.db.select().from(recoveryCodes);
    expect(stored).toHaveLength(10);
    for (const code of generated.codes) {
      expect(stored.some((row) => row.codeHash === code)).toBe(false);
    }

    const code = generated.codes[0] ?? "";
    const verifyResponse = await authRequest(center.app, "/recovery-codes/verify", {
      method: "POST",
      body: { email, code },
    });
    expect(verifyResponse.status).toBe(200);
    expect(await verifyResponse.json()).toEqual({ status: true, remainingCodes: 9 });
    const recoveryCookie = mergeCookies(undefined, verifyResponse);
    const sessionResponse = await authRequest(center.app, "/get-session", {
      cookie: recoveryCookie,
    });
    expect((await sessionResponse.json()) as { user: { email: string } }).toMatchObject({
      user: { email },
    });

    const reuseResponse = await authRequest(center.app, "/recovery-codes/verify", {
      method: "POST",
      body: { email, code },
    });
    expect(reuseResponse.status).toBe(401);
  });

  it("rejects untrusted origins", async () => {
    const center = await createHarness();
    const { cookie, email } = await registerUser(center);
    const generateResponse = await authRequest(center.app, "/recovery-codes/generate", {
      method: "POST",
      cookie,
      body: {},
    });
    const generated = (await generateResponse.json()) as { codes: string[] };

    const untrusted = await authRequest(center.app, "/recovery-codes/verify", {
      method: "POST",
      origin: "https://evil.example.test",
      body: { email, code: generated.codes[0] },
    });
    expect(untrusted.status).toBe(403);

    const missingOrigin = await authRequest(center.app, "/recovery-codes/verify", {
      method: "POST",
      origin: null,
      body: { email, code: generated.codes[0] },
    });
    expect(missingOrigin.status).toBe(403);

    const valid = await authRequest(center.app, "/recovery-codes/verify", {
      method: "POST",
      body: { email, code: generated.codes[0] },
    });
    expect(valid.status).toBe(200);
  });

  it("locks an account after repeated failures and checks account lockout", async () => {
    const center = await createHarness();
    const { cookie, email } = await registerUser(center);
    const generateResponse = await authRequest(center.app, "/recovery-codes/generate", {
      method: "POST",
      cookie,
      body: {},
    });
    const generated = (await generateResponse.json()) as { codes: string[] };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await authRequest(center.app, "/recovery-codes/verify", {
        method: "POST",
        body: { email, code: "WRONG-CODE-0000" },
      });
      expect(response.status).toBe(401);
    }

    const locked = await authRequest(center.app, "/recovery-codes/verify", {
      method: "POST",
      body: { email, code: "WRONG-CODE-0000" },
    });
    expect(locked.status).toBe(401);
    const lockedBody = (await locked.json()) as { code?: string };
    expect(lockedBody.code).toBe("INVALID_RECOVERY_CODE");
    const attempts = await center.db.db.select().from(recoveryAttempts);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.failures).toBe(5);
    expect(attempts[0]?.lockedUntil).toBeInstanceOf(Date);

    center.clock.now = new Date(center.clock.now.getTime() + 16 * 60 * 1000);
    const afterLock = await authRequest(center.app, "/recovery-codes/verify", {
      method: "POST",
      body: { email, code: generated.codes[0] },
    });
    expect(afterLock.status).toBe(200);
  });

  it("rate limits recovery verification requests", async () => {
    const center = await createHarness();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await authRequest(center.app, "/recovery-codes/verify", {
        method: "POST",
        body: { email: "nobody@example.test", code: "WRONG-CODE-0000" },
      });
      expect(response.status).toBe(401);
    }
    const limited = await authRequest(center.app, "/recovery-codes/verify", {
      method: "POST",
      body: { email: "nobody@example.test", code: "WRONG-CODE-0000" },
    });
    expect(limited.status).toBe(429);
  });
});
