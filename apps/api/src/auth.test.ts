import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type CBORType, encodeCBOR } from "@levischuck/tiny-cbor";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { createAuth } from "./auth.js";
import { type AuthConfig, loadAuthConfig } from "./config.js";
import { type OpenedDatabase, openAppDatabase } from "./db/index.js";
import { invites, passkeys, recoveryAttempts, recoveryCodes, users } from "./db/schema.js";
import { createInvite, resolveInvite } from "./invites.js";

const TEST_ORIGIN = "https://refrisson.test";
const TEST_SECRET = "test-secret-123456789012345678901234567890";

const tempDirs: string[] = [];
const databases: OpenedDatabase[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) {
    database.close();
  }
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function testConfig(overrides: Partial<AuthConfig> = {}): AuthConfig {
  return {
    baseURL: TEST_ORIGIN,
    origin: TEST_ORIGIN,
    rpID: "refrisson.test",
    rpName: "Refrisson",
    secret: TEST_SECRET,
    trustedOrigins: [TEST_ORIGIN],
    useSecureCookies: true,
    trustedProxyHeaders: false,
    ...overrides,
  };
}

interface Harness {
  dir: string;
  vaultRoot: string;
  db: OpenedDatabase;
  config: AuthConfig;
  clock: { now: Date };
  app: ReturnType<typeof createApp>;
}

async function createHarness(
  options: { config?: AuthConfig; clock?: { now: Date } } = {},
): Promise<Harness> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "refrisson-auth-"));
  tempDirs.push(dir);
  const vaultRoot = path.join(dir, "vaults");
  const db = openAppDatabase({ databasePath: path.join(dir, "auth.sqlite") });
  databases.push(db);
  const config = options.config ?? testConfig();
  const clock = options.clock ?? { now: new Date() };
  const auth = createAuth({ db: db.db, config, vaultRoot, now: () => clock.now });
  const app = createApp({ version: "0.1.0", auth });
  return { dir, vaultRoot, db, config, clock, app };
}

function cookiePairs(response: Response): string[] {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .filter((value): value is string => Boolean(value));
}

function mergeCookies(current: string | undefined, response: Response): string {
  const jar = new Map<string, string>();
  for (const pair of (current ?? "").split("; ").filter(Boolean)) {
    const index = pair.indexOf("=");
    jar.set(pair.slice(0, index), pair.slice(index + 1));
  }
  for (const pair of cookiePairs(response)) {
    const index = pair.indexOf("=");
    jar.set(pair.slice(0, index), pair.slice(index + 1));
  }
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

interface AuthRequestOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
  origin?: string | null;
  rawBody?: string;
}

async function authRequest(
  app: ReturnType<typeof createApp>,
  pathname: string,
  options: AuthRequestOptions = {},
): Promise<Response> {
  const headers = new Headers();
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.origin !== null) headers.set("origin", options.origin ?? TEST_ORIGIN);
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers.set("content-type", "application/json");
  }
  return app.request(`/api/auth${pathname}`, {
    method:
      options.method ??
      (options.body !== undefined || options.rawBody !== undefined ? "POST" : "GET"),
    headers,
    body:
      options.rawBody ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
  });
}

async function signInWithPasskey(
  center: Harness,
  authenticator: VirtualAuthenticator,
): Promise<string> {
  const optionsResponse = await authRequest(center.app, "/passkey/generate-authenticate-options");
  expect(optionsResponse.status).toBe(200);
  const options = (await optionsResponse.json()) as PasskeyAuthenticationOptions;
  const response = await authRequest(center.app, "/passkey/verify-authentication", {
    method: "POST",
    cookie: mergeCookies(undefined, optionsResponse),
    body: { response: authenticationResponse(authenticator, options) },
  });
  expect(response.status).toBe(200);
  return mergeCookies(undefined, response);
}

interface PasskeyRegistrationOptions {
  challenge: string;
  rp: { id: string; name?: string };
  authenticatorSelection?: { residentKey?: string; userVerification?: string };
}

interface PasskeyAuthenticationOptions {
  challenge: string;
}

interface VirtualAuthenticator {
  credentialId: string;
  privateKey: KeyObject;
  publicKeyCose: Uint8Array;
  counter: number;
}

function createVirtualAuthenticator(): VirtualAuthenticator {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x ?? "", "base64url");
  const y = Buffer.from(jwk.y ?? "", "base64url");
  const publicKeyCose = encodeCBOR(
    new Map<number, CBORType>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, new Uint8Array(x)],
      [-3, new Uint8Array(y)],
    ]),
  );
  return {
    credentialId: randomBytes(16).toString("base64url"),
    privateKey,
    publicKeyCose,
    counter: 0,
  };
}

function rpIdHash(rpID: string): Buffer {
  return createHash("sha256").update(rpID).digest();
}

function registrationResponse(
  authenticator: VirtualAuthenticator,
  options: PasskeyRegistrationOptions,
): Record<string, unknown> {
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.create",
      challenge: options.challenge,
      origin: TEST_ORIGIN,
      crossOrigin: false,
    }),
    "utf8",
  );
  const credentialId = Buffer.from(authenticator.credentialId, "base64url");
  const credentialLength = Buffer.alloc(2);
  credentialLength.writeUInt16BE(credentialId.length, 0);
  const authData = Buffer.concat([
    rpIdHash(options.rp.id),
    Buffer.from([0x45]),
    Buffer.alloc(4),
    Buffer.alloc(16),
    credentialLength,
    credentialId,
    Buffer.from(authenticator.publicKeyCose),
  ]);
  const attestationObject = encodeCBOR(
    new Map<string, CBORType>([
      ["fmt", "none"],
      ["attStmt", new Map<string | number, CBORType>()],
      ["authData", new Uint8Array(authData)],
    ]),
  );
  return {
    id: authenticator.credentialId,
    rawId: authenticator.credentialId,
    type: "public-key",
    response: {
      clientDataJSON: clientDataJSON.toString("base64url"),
      attestationObject: Buffer.from(attestationObject).toString("base64url"),
      transports: ["internal"],
    },
    clientExtensionResults: {},
  };
}

function authenticationResponse(
  authenticator: VirtualAuthenticator,
  options: PasskeyAuthenticationOptions,
): Record<string, unknown> {
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge: options.challenge,
      origin: TEST_ORIGIN,
      crossOrigin: false,
    }),
    "utf8",
  );
  authenticator.counter += 1;
  const signCount = Buffer.alloc(4);
  signCount.writeUInt32BE(authenticator.counter, 0);
  const authData = Buffer.concat([rpIdHash("refrisson.test"), Buffer.from([0x05]), signCount]);
  const clientHash = createHash("sha256").update(clientDataJSON).digest();
  const signature = sign("sha256", Buffer.concat([authData, clientHash]), {
    key: authenticator.privateKey,
    dsaEncoding: "der",
  });
  return {
    id: authenticator.credentialId,
    rawId: authenticator.credentialId,
    type: "public-key",
    response: {
      clientDataJSON: clientDataJSON.toString("base64url"),
      authenticatorData: authData.toString("base64url"),
      signature: signature.toString("base64url"),
    },
    clientExtensionResults: {},
  };
}

describe("auth configuration", () => {
  it("derives origin, RP ID, secure cookies, and trusted origins", () => {
    const config = loadAuthConfig({
      APP_ORIGIN: "https://assistant.example.test/",
      BETTER_AUTH_SECRET: TEST_SECRET,
      AUTH_TRUSTED_ORIGINS: "https://other.example.test, https://assistant.example.test",
    });
    expect(config.baseURL).toBe("https://assistant.example.test");
    expect(config.rpID).toBe("assistant.example.test");
    expect(config.trustedOrigins).toEqual([
      "https://assistant.example.test",
      "https://other.example.test",
    ]);
    expect(config.useSecureCookies).toBe(true);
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

    const sessionCookie = mergeCookies(undefined, verifyResponse);
    const sessionResponse = await authRequest(center.app, "/get-session", {
      cookie: sessionCookie,
    });
    expect((await sessionResponse.json()) as { user: { id: string } }).toMatchObject({
      user: { id: verifyBody.user.id },
    });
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
  async function registerUser(
    center: Harness,
  ): Promise<{ cookie: string; email: string; authenticator: VirtualAuthenticator }> {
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
    const options = (await optionsResponse.json()) as PasskeyRegistrationOptions;
    const verifyResponse = await authRequest(center.app, "/passkey/verify-registration", {
      method: "POST",
      cookie: mergeCookies(undefined, optionsResponse),
      body: { response: registrationResponse(authenticator, options) },
    });
    expect(verifyResponse.status).toBe(200);
    return {
      cookie: mergeCookies(undefined, verifyResponse),
      email: "person@example.test",
      authenticator,
    };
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
    expect(locked.status).toBe(429);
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
