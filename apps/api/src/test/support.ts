import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type CBORType, encodeCBOR } from "@levischuck/tiny-cbor";
import type { Hono } from "hono";
import { expect } from "vitest";
import { createApp } from "../app.js";
import { type AppAuth, createAuth } from "../auth.js";
import type {
  AuthConfig,
  CredentialConfig,
  DataConfig,
  SearchConfig,
  UsageConfig,
} from "../config.js";
import { type OpenedDatabase, openAppDatabase } from "../db/index.js";
import { createInvite } from "../invites.js";
import type { ProviderCatalog } from "../provider-catalog.js";
import { createStepUpStore, type StepUpStore } from "../step-up.js";
import type { PageFetcher } from "../web-tools.js";
import {
  createWorkspaceService,
  type WorkspaceLimits,
  type WorkspaceService,
} from "../workspace.js";

export const TEST_ORIGIN = "https://refrisson.test";
export const TEST_SECRET = randomBytes(32).toString("hex");

const tempDirs: string[] = [];
const databases: OpenedDatabase[] = [];

export async function cleanupHarnesses(): Promise<void> {
  for (const database of databases.splice(0)) {
    database.close();
  }
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
}

export function testConfig(overrides: Partial<AuthConfig> = {}): AuthConfig {
  return {
    baseURL: TEST_ORIGIN,
    origin: TEST_ORIGIN,
    rpID: "refrisson.test",
    rpName: "Refrisson",
    appName: "Refrisson",
    secret: TEST_SECRET,
    trustedOrigins: [TEST_ORIGIN],
    useSecureCookies: true,
    trustedProxyHeaders: false,
    ipAddressHeaders: ["x-forwarded-for"],
    trustedProxies: [],
    ...overrides,
  };
}

export interface Harness {
  dir: string;
  vaultRoot: string;
  workspaceRoot: string;
  dataConfig: DataConfig;
  db: OpenedDatabase;
  config: AuthConfig;
  credentialConfig: CredentialConfig;
  usageConfig: UsageConfig;
  clock: { now: Date };
  auth: AppAuth;
  stepUp: StepUpStore;
  workspace: WorkspaceService;
  app: ReturnType<typeof createApp>;
}

export function testCredentialConfig(overrides: Partial<CredentialConfig> = {}): CredentialConfig {
  return {
    masterKey: randomBytes(32),
    keyVersion: 1,
    previousMasterKeys: {},
    providerBaseUrls: {},
    defaultProvider: "opencode-go",
    defaultModel: "deepseek-v4.1-flash",
    ...overrides,
  };
}

export function testUsageConfig(overrides: Partial<UsageConfig> = {}): UsageConfig {
  return {
    monthlyCapTokens: null,
    providerMonthlyCapTokens: {},
    ...overrides,
  };
}

export function testSearchConfig(overrides: Partial<SearchConfig> = {}): SearchConfig {
  return {
    provider: "brave",
    baseUrl: "https://api.search.brave.com/res/v1",
    ...overrides,
  };
}

export async function createHarness(
  options: {
    config?: AuthConfig;
    credentialConfig?: Partial<CredentialConfig>;
    usageConfig?: Partial<UsageConfig>;
    searchConfig?: Partial<SearchConfig>;
    fetchPage?: PageFetcher;
    providerCatalog?: ProviderCatalog;
    workspaceLimits?: Partial<WorkspaceLimits>;
    workspaceRequireMountMarker?: boolean;
    clock?: { now: Date };
  } = {},
): Promise<Harness> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "refrisson-auth-"));
  tempDirs.push(dir);
  const vaultRoot = path.join(dir, "vaults");
  const workspaceRoot = path.join(dir, "workspaces");
  const dataConfig: DataConfig = {
    dataDir: dir,
    databasePath: path.join(dir, "auth.sqlite"),
    vaultRoot,
    workspaceRoot,
    workspaceRequireMountMarker: options.workspaceRequireMountMarker ?? false,
  };
  const db = openAppDatabase({ databasePath: dataConfig.databasePath });
  databases.push(db);
  const config = options.config ?? testConfig();
  const credentialConfig = testCredentialConfig(options.credentialConfig);
  const usageConfig = testUsageConfig(options.usageConfig);
  const clock = options.clock ?? { now: new Date() };
  const stepUp = createStepUpStore({ now: () => clock.now });
  const auth = createAuth({
    db: db.db,
    config,
    vaultRoot,
    stepUp,
    now: () => clock.now,
  });
  const workspace = createWorkspaceService({
    db: db.db,
    dataConfig,
    now: () => clock.now,
    limits: { pollIntervalMs: 5, ...options.workspaceLimits },
  });
  const app = createApp({
    version: "0.1.0",
    auth,
    setup: {
      db: db.db,
      config,
      trustedOrigins: config.trustedOrigins,
      now: () => clock.now,
    },
    settings: {
      db: db.db,
      credentialConfig,
      catalog: options.providerCatalog,
      trustedOrigins: config.trustedOrigins,
      now: () => clock.now,
    },
    credentials: {
      db: db.db,
      config: credentialConfig,
      trustedOrigins: config.trustedOrigins,
      now: () => clock.now,
    },
    models: {
      db: db.db,
      config: credentialConfig,
      catalog: options.providerCatalog,
    },
    modelChecks: {
      db: db.db,
      credentialConfig,
      usageConfig,
      catalog: options.providerCatalog,
      vaultRoot,
      trustedOrigins: config.trustedOrigins,
      now: () => clock.now,
    },
    conversations: {
      db: db.db,
      credentialConfig,
      usageConfig,
      catalog: options.providerCatalog,
      searchConfig: testSearchConfig(options.searchConfig),
      vaultRoot,
      workspace,
      trustedOrigins: config.trustedOrigins,
      fetchPage: options.fetchPage,
      now: () => clock.now,
    },
    memories: {
      db: db.db,
      vaultRoot,
      trustedOrigins: config.trustedOrigins,
      now: () => clock.now,
    },
    notes: {
      db: db.db,
      credentialConfig,
      usageConfig,
      catalog: options.providerCatalog,
      vaultRoot,
      trustedOrigins: config.trustedOrigins,
      fetchPage: options.fetchPage,
      now: () => clock.now,
    },
    audit: {
      db: db.db,
    },
    exports: {
      db: db.db,
      vaultRoot,
      workspace,
      trustedOrigins: config.trustedOrigins,
      now: () => clock.now,
    },
    usage: {
      db: db.db,
      config: usageConfig,
      now: () => clock.now,
    },
    workspace: {
      service: workspace,
      stepUp,
      trustedOrigins: config.trustedOrigins,
    },
  });
  return {
    dir,
    vaultRoot,
    workspaceRoot,
    dataConfig,
    db,
    config,
    credentialConfig,
    usageConfig,
    clock,
    auth,
    stepUp,
    workspace,
    app,
  };
}

export function cookiePairs(response: Response): string[] {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .filter((value): value is string => Boolean(value));
}

export function mergeCookies(current: string | undefined, response: Response): string {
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

export interface ApiRequestOptions {
  method?: string;
  body?: unknown;
  rawBody?: string;
  cookie?: string;
  account?: TestAccount;
  origin?: string | null;
  headers?: Record<string, string>;
}

export async function apiRequest(
  app: Hono,
  pathname: string,
  options: ApiRequestOptions = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  const cookie = options.account?.cookie ?? options.cookie;
  if (cookie) headers.set("cookie", cookie);
  if (options.origin !== null) headers.set("origin", options.origin ?? TEST_ORIGIN);
  if (
    !headers.has("content-type") &&
    (options.body !== undefined || options.rawBody !== undefined)
  ) {
    headers.set("content-type", "application/json");
  }
  return app.request(pathname, {
    method:
      options.method ??
      (options.body !== undefined || options.rawBody !== undefined ? "POST" : "GET"),
    headers,
    body:
      options.rawBody ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
  });
}

export async function requestAs(
  app: Hono,
  account: TestAccount,
  pathname: string,
  options: Omit<ApiRequestOptions, "account" | "cookie"> = {},
): Promise<Response> {
  return apiRequest(app, pathname, { ...options, account });
}

export interface AuthRequestOptions {
  method?: string;
  body?: unknown;
  rawBody?: string;
  cookie?: string;
  origin?: string | null;
  headers?: Record<string, string>;
}

export async function authRequest(
  app: Hono,
  pathname: string,
  options: AuthRequestOptions = {},
): Promise<Response> {
  return apiRequest(app, `/api/auth${pathname}`, options);
}

export interface PasskeyRegistrationOptions {
  challenge: string;
  rp: { id: string; name?: string };
  authenticatorSelection?: { residentKey?: string; userVerification?: string };
}

export interface PasskeyAuthenticationOptions {
  challenge: string;
}

export interface VirtualAuthenticator {
  credentialId: string;
  privateKey: KeyObject;
  publicKeyCose: Uint8Array;
  counter: number;
}

export function createVirtualAuthenticator(): VirtualAuthenticator {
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

export function registrationResponse(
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

export function authenticationResponse(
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

export async function signInWithPasskey(
  center: Harness,
  authenticator: VirtualAuthenticator,
  options: { stepUp?: boolean; existingCookie?: string } = {},
): Promise<string> {
  const optionsResponse = await authRequest(center.app, "/passkey/generate-authenticate-options");
  expect(optionsResponse.status).toBe(200);
  const passkeyOptions = (await optionsResponse.json()) as PasskeyAuthenticationOptions;
  const response = await authRequest(center.app, "/passkey/verify-authentication", {
    method: "POST",
    cookie: mergeCookies(options.existingCookie, optionsResponse),
    headers: options.stepUp ? { "x-refrisson-step-up": "1" } : {},
    body: { response: authenticationResponse(authenticator, passkeyOptions) },
  });
  expect(response.status).toBe(200);
  return mergeCookies(options.existingCookie, response);
}

export async function stepUpWithPasskey(center: Harness, account: TestAccount): Promise<string> {
  const cookie = await signInWithPasskey(center, account.authenticator, {
    stepUp: true,
    existingCookie: account.cookie,
  });
  account.cookie = cookie;
  return cookie;
}

export interface TestAccount {
  id: string;
  email: string;
  name: string;
  cookie: string;
  authenticator: VirtualAuthenticator;
}

export interface RegisterTestAccountOptions {
  email: string;
  name?: string;
  passkeyName?: string;
}

export async function registerTestAccount(
  center: Harness,
  options: RegisterTestAccountOptions,
): Promise<TestAccount> {
  const email = options.email.trim().toLowerCase();
  const name = options.name ?? email;
  const invite = await createInvite(center.db.db, center.config.secret, {
    email,
    name,
    now: center.clock.now,
  });
  const authenticator = createVirtualAuthenticator();
  const optionsResponse = await authRequest(
    center.app,
    `/passkey/generate-register-options?context=${encodeURIComponent(invite.token)}`,
  );
  expect(optionsResponse.status).toBe(200);
  const registrationOptions = (await optionsResponse.json()) as PasskeyRegistrationOptions;
  const verifyResponse = await authRequest(center.app, "/passkey/verify-registration", {
    method: "POST",
    cookie: mergeCookies(undefined, optionsResponse),
    body: {
      response: registrationResponse(authenticator, registrationOptions),
      ...(options.passkeyName ? { name: options.passkeyName } : {}),
    },
  });
  expect(verifyResponse.status).toBe(200);
  const body = (await verifyResponse.json()) as {
    user: { id: string; email: string; name: string };
  };
  return {
    id: body.user.id,
    email: body.user.email,
    name: body.user.name,
    cookie: mergeCookies(undefined, verifyResponse),
    authenticator,
  };
}

export interface TwoAccountFixture {
  harness: Harness;
  owner: TestAccount;
  other: TestAccount;
}

export async function createTwoAccountFixture(
  options: {
    credentialConfig?: Partial<CredentialConfig>;
    usageConfig?: Partial<UsageConfig>;
    searchConfig?: Partial<SearchConfig>;
    fetchPage?: PageFetcher;
    providerCatalog?: ProviderCatalog;
  } = {},
): Promise<TwoAccountFixture> {
  const harness = await createHarness({
    credentialConfig: options.credentialConfig,
    usageConfig: options.usageConfig,
    searchConfig: options.searchConfig,
    fetchPage: options.fetchPage,
    providerCatalog: options.providerCatalog,
  });
  const owner = await registerTestAccount(harness, { email: "owner@example.test", name: "Owner" });
  const other = await registerTestAccount(harness, { email: "other@example.test", name: "Other" });
  return { harness, owner, other };
}

export interface CrossAccountCheckOptions {
  app: Hono;
  owner: TestAccount;
  other: TestAccount;
  pathname: string;
  method?: string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
}

export async function expectCrossAccountForbidden(
  options: CrossAccountCheckOptions,
): Promise<{ ownerResponse: Response; otherResponse: Response }> {
  const { app, owner, other, pathname, ...requestOptions } = options;
  const ownerResponse = await requestAs(app, owner, pathname, requestOptions);
  if (!ownerResponse.ok) {
    throw new Error(
      `Expected owner request to ${pathname} to succeed, got HTTP ${ownerResponse.status}`,
    );
  }
  const otherResponse = await requestAs(app, other, pathname, requestOptions);
  if (otherResponse.status !== 403) {
    throw new Error(
      `Expected cross-account request to ${pathname} to return HTTP 403, got HTTP ${otherResponse.status}`,
    );
  }
  return { ownerResponse, otherResponse };
}
