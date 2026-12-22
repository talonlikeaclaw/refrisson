import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import {
  providerCredentialDeleteResponseSchema,
  providerCredentialListResponseSchema,
  providerCredentialMetadataSchema,
  providerCredentialTestResponseSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadCredentialConfig } from "./config.js";
import { credentialAad, decryptCredential } from "./credential-crypto.js";
import { rotateProviderCredentials } from "./credentials.js";
import { auditEvents, providerKeys } from "./db/schema.js";
import { createProviderTester } from "./provider-test.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  expectCrossAccountForbidden,
  type TwoAccountFixture,
} from "./test/support.js";

const provider = "test-provider";
const secret = "provider-secret-key-1234";

interface MockProvider {
  baseUrl: string;
  requests: Array<{ url?: string; authorization?: string }>;
  setStatus(status: number): void;
  close(): Promise<void>;
}

const servers: MockProvider[] = [];

async function startMockProvider(expectedApiKey: string): Promise<MockProvider> {
  let status = 200;
  const requests: MockProvider["requests"] = [];
  const server = createServer((request, response) => {
    requests.push({ url: request.url, authorization: request.headers.authorization });
    if (request.url !== "/models") {
      response.statusCode = 404;
    } else if (request.headers.authorization !== `Bearer ${expectedApiKey}`) {
      response.statusCode = 401;
    } else {
      response.statusCode = status;
    }
    response.end("{}");
  });

  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mock provider did not bind a TCP port");
  }

  const mock: MockProvider = {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    setStatus(value) {
      status = value;
    },
    close: async () => {
      const closed = once(server, "close");
      server.close();
      await closed;
    },
  };
  servers.push(mock);
  return mock;
}

async function createFixtureWithProvider(
  expectedKey = secret,
): Promise<{ fixture: TwoAccountFixture; providerMock: MockProvider }> {
  const providerMock = await startMockProvider(expectedKey);
  const fixture = await createTwoAccountFixture({
    credentialConfig: { providerBaseUrls: { [provider]: providerMock.baseUrl } },
  });
  return { fixture, providerMock };
}

async function addCredential(
  fixture: TwoAccountFixture,
  apiKey = secret,
  account = fixture.owner,
  expectedStatus = 201,
): Promise<ReturnType<typeof providerCredentialMetadataSchema.parse>> {
  const response = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
    account,
    method: "POST",
    body: { provider, apiKey },
  });
  expect(response.status).toBe(expectedStatus);
  return providerCredentialMetadataSchema.parse(await response.json());
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await cleanupHarnesses();
});

describe("credential configuration", () => {
  const masterKey = randomBytes(32).toString("base64");

  it("requires a base64 32-byte master key and parses optional provider URLs", () => {
    expect(() => loadCredentialConfig({})).toThrow("CREDENTIAL_MASTER_KEY is required");
    expect(() => loadCredentialConfig({ CREDENTIAL_MASTER_KEY: "not-a-valid-key" })).toThrow(
      "CREDENTIAL_MASTER_KEY must be a base64-encoded 32-byte key",
    );
    expect(() =>
      loadCredentialConfig({
        CREDENTIAL_MASTER_KEY: masterKey,
        CREDENTIAL_KEY_VERSION: "0",
      }),
    ).toThrow("CREDENTIAL_KEY_VERSION must be a positive integer");
    expect(() =>
      loadCredentialConfig({
        CREDENTIAL_MASTER_KEY: masterKey,
        PROVIDER_BASE_URLS: "{",
      }),
    ).toThrow("PROVIDER_BASE_URLS must be a JSON object");
    expect(() =>
      loadCredentialConfig({
        CREDENTIAL_MASTER_KEY: masterKey,
        PROVIDER_BASE_URLS: JSON.stringify({ [provider]: "ftp://example.test" }),
      }),
    ).toThrow("must use http or https");
    expect(() =>
      loadCredentialConfig({
        CREDENTIAL_MASTER_KEY: masterKey,
        DEFAULT_PROVIDER: "Bad Provider",
      }),
    ).toThrow("DEFAULT_PROVIDER must be a lowercase provider name");
    expect(() =>
      loadCredentialConfig({
        CREDENTIAL_MASTER_KEY: masterKey,
        DEFAULT_MODEL: "bad model",
      }),
    ).toThrow("DEFAULT_MODEL must be a model ID");

    const previousKey = randomBytes(32).toString("base64");
    const defaults = loadCredentialConfig({ CREDENTIAL_MASTER_KEY: masterKey });
    expect(defaults.defaultProvider).toBe("opencode-go");
    expect(defaults.defaultModel).toBe("deepseek-v4.1-flash");
    expect(defaults.previousMasterKeys).toEqual({});

    const config = loadCredentialConfig({
      CREDENTIAL_MASTER_KEY: masterKey,
      CREDENTIAL_KEY_VERSION: "2",
      CREDENTIAL_PREVIOUS_MASTER_KEYS: JSON.stringify({ 1: previousKey }),
      PROVIDER_BASE_URLS: JSON.stringify({ "opencode-go": "https://api.example.test/v1/" }),
      DEFAULT_PROVIDER: "local-provider",
      DEFAULT_MODEL: "local-model",
    });
    expect(config.masterKey.length).toBe(32);
    expect(config.keyVersion).toBe(2);
    expect(config.previousMasterKeys[1]).toEqual(Buffer.from(previousKey, "base64"));
    expect(config.providerBaseUrls).toEqual({ "opencode-go": "https://api.example.test/v1" });
    expect(config.defaultProvider).toBe("local-provider");
    expect(config.defaultModel).toBe("local-model");
  });

  it("rejects malformed previous master key maps and current-version duplicates", () => {
    const masterKey = randomBytes(32).toString("base64");
    const previousKey = randomBytes(32).toString("base64");
    const parse = (raw: string, version = "2") =>
      loadCredentialConfig({
        CREDENTIAL_MASTER_KEY: masterKey,
        CREDENTIAL_KEY_VERSION: version,
        CREDENTIAL_PREVIOUS_MASTER_KEYS: raw,
      });

    expect(() => parse("{")).toThrow("CREDENTIAL_PREVIOUS_MASTER_KEYS must be a JSON object");
    expect(() => parse("[]")).toThrow("CREDENTIAL_PREVIOUS_MASTER_KEYS must be a JSON object");
    expect(() => parse("null")).toThrow("CREDENTIAL_PREVIOUS_MASTER_KEYS must be a JSON object");
    expect(() => parse(JSON.stringify({ 0: previousKey }))).toThrow(
      "CREDENTIAL_PREVIOUS_MASTER_KEYS has an invalid key version: 0",
    );
    expect(() => parse(JSON.stringify({ 1.5: previousKey }))).toThrow(
      "CREDENTIAL_PREVIOUS_MASTER_KEYS has an invalid key version: 1.5",
    );
    expect(() => parse(JSON.stringify({ 2: previousKey }))).toThrow(
      "CREDENTIAL_PREVIOUS_MASTER_KEYS must not include CREDENTIAL_KEY_VERSION 2",
    );
    expect(() => parse(JSON.stringify({ 1: 123 }))).toThrow(
      "CREDENTIAL_PREVIOUS_MASTER_KEYS entry for version 1 must be a base64-encoded 32-byte key",
    );
    expect(() => parse(JSON.stringify({ 1: "not-a-key" }))).toThrow(
      "CREDENTIAL_PREVIOUS_MASTER_KEYS entry for version 1 must be a base64-encoded 32-byte key",
    );
    expect(() => parse(JSON.stringify({ 1: previousKey }), "1")).toThrow(
      "CREDENTIAL_PREVIOUS_MASTER_KEYS must not include CREDENTIAL_KEY_VERSION 1",
    );
  });
});

describe("provider tester", () => {
  it("requires an explicit provider base URL", async () => {
    await expect(
      createProviderTester({})({ provider: "opencode-go", apiKey: secret }),
    ).rejects.toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });

    const calls: Array<{ url?: string; authorization?: string }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({ url: String(url), authorization: headers.get("authorization") ?? undefined });
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      await createProviderTester({ "opencode-go": "https://provider.example.test/v1" })({
        provider: "opencode-go",
        apiKey: secret,
      });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls).toEqual([
      {
        url: "https://provider.example.test/v1/models",
        authorization: `Bearer ${secret}`,
      },
    ]);
  });
});

describe("provider credentials API", () => {
  it("adds, lists, replaces, and deletes a credential with safe metadata", async () => {
    const { fixture } = await createFixtureWithProvider();

    const addResponse = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      account: fixture.owner,
      method: "POST",
      body: { provider, apiKey: secret },
    });
    expect(addResponse.status).toBe(201);
    const addText = await addResponse.text();
    expect(addText).not.toContain(secret);
    const added = providerCredentialMetadataSchema.parse(JSON.parse(addText));
    expect(added).toMatchObject({
      provider,
      lastFour: secret.slice(-4),
      algorithm: "aes-256-gcm",
      keyVersion: 1,
      lastUsedAt: null,
    });

    const rows = await fixture.harness.db.db.select().from(providerKeys);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (!row) throw new Error("Expected a stored credential row");
    expect(row.userId).toBe(fixture.owner.id);
    expect(row.ciphertext).not.toContain(secret);
    expect(row.nonce).not.toContain(secret);
    expect(
      decryptCredential(
        row,
        { key: fixture.harness.credentialConfig.masterKey, keyVersion: 1 },
        credentialAad(fixture.owner.id, provider),
      ),
    ).toBe(secret);

    const listResponse = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      account: fixture.owner,
    });
    expect(listResponse.status).toBe(200);
    const listText = await listResponse.text();
    expect(listText).not.toContain(secret);
    expect(providerCredentialListResponseSchema.parse(JSON.parse(listText))).toEqual({
      credentials: [added],
    });

    const invalidResponse = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      account: fixture.owner,
      method: "POST",
      body: { provider: "Invalid Provider", apiKey: secret },
    });
    expect(invalidResponse.status).toBe(400);
    expect(await invalidResponse.text()).not.toContain(secret);

    const replacementSecret = "replacement-secret-key-9999";
    const replaceResponse = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      account: fixture.owner,
      method: "POST",
      body: { provider, apiKey: replacementSecret },
    });
    expect(replaceResponse.status).toBe(200);
    const replaceText = await replaceResponse.text();
    expect(replaceText).not.toContain(replacementSecret);
    const replaced = providerCredentialMetadataSchema.parse(JSON.parse(replaceText));
    expect(replaced.id).toBe(added.id);
    expect(replaced.lastFour).toBe(replacementSecret.slice(-4));
    expect(await fixture.harness.db.db.select().from(providerKeys)).toHaveLength(1);

    const deleteResponse = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${added.id}`,
      { account: fixture.owner, method: "DELETE" },
    );
    expect(deleteResponse.status).toBe(200);
    expect(providerCredentialDeleteResponseSchema.parse(await deleteResponse.json())).toEqual({
      ok: true,
    });
    expect(await fixture.harness.db.db.select().from(providerKeys)).toHaveLength(0);

    const audits = await fixture.harness.db.db.select().from(auditEvents);
    expect(
      audits.map((event) => event.action).filter((action) => action.startsWith("credential.")),
    ).toEqual(["credential.added", "credential.replaced", "credential.deleted"]);
  });

  it("tests a stored credential against the configured provider", async () => {
    const { fixture, providerMock } = await createFixtureWithProvider();
    const metadata = await addCredential(fixture);

    const response = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${metadata.id}/test`,
      { account: fixture.owner, method: "POST" },
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(secret);
    expect(providerCredentialTestResponseSchema.parse(JSON.parse(text))).toMatchObject({
      ok: true,
      provider,
      lastFour: secret.slice(-4),
    });
    expect(providerMock.requests).toEqual([{ url: "/models", authorization: `Bearer ${secret}` }]);
    const rows = await fixture.harness.db.db.select().from(providerKeys);
    expect(rows[0]?.lastUsedAt).toBeInstanceOf(Date);
  });

  it("tests older credentials with previous master keys and rejects missing versions", async () => {
    const { fixture, providerMock } = await createFixtureWithProvider();
    const metadata = await addCredential(fixture);
    const oldKey = fixture.harness.credentialConfig.masterKey;
    Object.assign(fixture.harness.credentialConfig, {
      masterKey: randomBytes(32),
      keyVersion: 2,
      previousMasterKeys: { 1: oldKey },
    });

    const response = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${metadata.id}/test`,
      { account: fixture.owner, method: "POST" },
    );
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain(secret);
    expect(providerMock.requests).toEqual([{ url: "/models", authorization: `Bearer ${secret}` }]);
    const rows = await fixture.harness.db.db.select().from(providerKeys);
    expect(rows[0]?.keyVersion).toBe(1);
    expect(rows[0]?.lastUsedAt).toBeInstanceOf(Date);

    fixture.harness.credentialConfig.previousMasterKeys = {};
    const missingResponse = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${metadata.id}/test`,
      { account: fixture.owner, method: "POST" },
    );
    expect(missingResponse.status).toBe(500);
    const missingText = await missingResponse.text();
    expect(missingText).not.toContain(secret);
    expect(JSON.parse(missingText)).toEqual({ error: "Credential cannot be read" });
    expect(providerMock.requests).toHaveLength(1);
  });

  it("rotates stored credentials and preserves metadata and audit privacy", async () => {
    const { fixture, providerMock } = await createFixtureWithProvider();
    fixture.harness.clock.now = new Date("2026-12-21T10:00:00.000Z");
    const ownerMetadata = await addCredential(fixture);
    const otherSecret = "other-provider-secret-5678";
    const otherMetadata = await addCredential(fixture, otherSecret, fixture.other);
    fixture.harness.clock.now = new Date("2026-12-21T11:00:00.000Z");
    const testResponse = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${ownerMetadata.id}/test`,
      { account: fixture.owner, method: "POST" },
    );
    expect(testResponse.status).toBe(200);

    const beforeRows = await fixture.harness.db.db.select().from(providerKeys);
    const oldKey = fixture.harness.credentialConfig.masterKey;
    const newKey = randomBytes(32);
    const rotatedConfig = {
      ...fixture.harness.credentialConfig,
      masterKey: newKey,
      keyVersion: 2,
      previousMasterKeys: { 1: oldKey },
    };
    const rotationTime = new Date("2026-12-21T13:00:00.000Z");
    const result = rotateProviderCredentials({
      db: fixture.harness.db.db,
      config: rotatedConfig,
      now: () => rotationTime,
    });
    expect(result).toEqual({ rotated: 2, unchanged: 0 });

    const afterRows = await fixture.harness.db.db.select().from(providerKeys);
    const plaintextByUser = new Map([
      [fixture.owner.id, secret],
      [fixture.other.id, otherSecret],
    ]);
    for (const before of beforeRows) {
      const after = afterRows.find((row) => row.id === before.id);
      expect(after).toMatchObject({
        id: before.id,
        userId: before.userId,
        provider: before.provider,
        algorithm: "aes-256-gcm",
        keyVersion: 2,
        lastFour: before.lastFour,
      });
      expect(after?.ciphertext).not.toBe(before.ciphertext);
      expect(after?.nonce).not.toBe(before.nonce);
      expect(after?.createdAt.getTime()).toBe(before.createdAt.getTime());
      expect(after?.lastUsedAt?.getTime() ?? null).toBe(before.lastUsedAt?.getTime() ?? null);
      if (!after) throw new Error("Expected rotated credential");
      const plaintext = plaintextByUser.get(after.userId);
      if (!plaintext) throw new Error("Expected test plaintext");
      expect(
        decryptCredential(
          after,
          { key: newKey, keyVersion: 2 },
          credentialAad(after.userId, after.provider),
        ),
      ).toBe(plaintext);
    }

    const audits = await fixture.harness.db.db.select().from(auditEvents);
    const rotatedAudits = audits.filter((event) => event.action === "credential.rotated");
    expect(rotatedAudits).toHaveLength(2);
    expect(rotatedAudits.map((event) => event.userId).sort()).toEqual(
      [fixture.owner.id, fixture.other.id].sort(),
    );
    expect(rotatedAudits.map((event) => event.targetId).sort()).toEqual(
      [ownerMetadata.id, otherMetadata.id].sort(),
    );
    for (const event of rotatedAudits) {
      expect(JSON.parse(event.metadataJson)).toEqual({ provider });
      expect(event.createdAt.getTime()).toBe(rotationTime.getTime());
    }
    expect(JSON.stringify(rotatedAudits)).not.toContain(secret);
    expect(JSON.stringify(rotatedAudits)).not.toContain(otherSecret);

    const again = rotateProviderCredentials({
      db: fixture.harness.db.db,
      config: rotatedConfig,
      now: () => new Date("2026-12-21T14:00:00.000Z"),
    });
    expect(again).toEqual({ rotated: 0, unchanged: 2 });
    const auditsAfter = await fixture.harness.db.db.select().from(auditEvents);
    expect(auditsAfter.filter((event) => event.action === "credential.rotated")).toHaveLength(2);

    Object.assign(fixture.harness.credentialConfig, rotatedConfig);
    const rotatedTest = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${ownerMetadata.id}/test`,
      { account: fixture.owner, method: "POST" },
    );
    expect(rotatedTest.status).toBe(200);
    expect(providerMock.requests.at(-1)?.authorization).toBe(`Bearer ${secret}`);
  });

  it("rolls back rotation when any credential cannot be decrypted", async () => {
    const { fixture } = await createFixtureWithProvider();
    await addCredential(fixture);
    const otherSecret = "other-provider-secret-5678";
    await addCredential(fixture, otherSecret, fixture.other);
    const rows = await fixture.harness.db.db.select().from(providerKeys);
    const sorted = [...rows].sort((left, right) =>
      left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
    );
    const last = sorted.at(-1);
    if (!last) throw new Error("Expected stored credentials");
    await fixture.harness.db.db
      .update(providerKeys)
      .set({ keyVersion: 99 })
      .where(eq(providerKeys.id, last.id));

    const beforeRows = await fixture.harness.db.db.select().from(providerKeys);
    const beforeAudits = await fixture.harness.db.db.select().from(auditEvents);
    const oldKey = fixture.harness.credentialConfig.masterKey;
    let failure: unknown;
    try {
      rotateProviderCredentials({
        db: fixture.harness.db.db,
        config: {
          ...fixture.harness.credentialConfig,
          masterKey: randomBytes(32),
          keyVersion: 2,
          previousMasterKeys: { 1: oldKey },
        },
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("Unsupported credential key version");
    expect((failure as Error).message).not.toContain(secret);
    expect((failure as Error).message).not.toContain(otherSecret);

    const afterRows = await fixture.harness.db.db.select().from(providerKeys);
    for (const before of beforeRows) {
      expect(afterRows.find((row) => row.id === before.id)).toEqual(before);
    }
    const afterAudits = await fixture.harness.db.db.select().from(auditEvents);
    expect(afterAudits).toHaveLength(beforeAudits.length);
    expect(afterAudits.some((event) => event.action === "credential.rotated")).toBe(false);
  });

  it("returns clear errors when the provider is missing, rejects the key, or fails", async () => {
    const unconfiguredFixture = await createTwoAccountFixture();
    const unconfiguredMetadata = await addCredential(unconfiguredFixture);
    const unconfiguredResponse = await apiRequest(
      unconfiguredFixture.harness.app,
      `/api/providers/credentials/${unconfiguredMetadata.id}/test`,
      { account: unconfiguredFixture.owner, method: "POST" },
    );
    expect(unconfiguredResponse.status).toBe(503);
    expect(await unconfiguredResponse.json()).toEqual({
      error: "Provider test is not configured",
    });

    const { fixture, providerMock } = await createFixtureWithProvider("expected-provider-key-1234");
    const wrongKey = "wrong-provider-secret-5678";
    const wrongMetadata = await addCredential(fixture, wrongKey);
    const invalidResponse = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${wrongMetadata.id}/test`,
      { account: fixture.owner, method: "POST" },
    );
    expect(invalidResponse.status).toBe(400);
    const invalidText = await invalidResponse.text();
    expect(invalidText).not.toContain(wrongKey);
    expect(JSON.parse(invalidText)).toEqual({ error: "The provider rejected the credential" });

    const goodMetadata = await addCredential(
      fixture,
      "expected-provider-key-1234",
      fixture.owner,
      200,
    );
    providerMock.setStatus(500);
    const failureResponse = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${goodMetadata.id}/test`,
      { account: fixture.owner, method: "POST" },
    );
    expect(failureResponse.status).toBe(502);
    const failureText = await failureResponse.text();
    expect(failureText).not.toContain("expected-provider-key-1234");
    expect(JSON.parse(failureText)).toEqual({ error: "Provider test failed with HTTP 500" });
  });

  it("isolates credentials and enforces a session and trusted origin", async () => {
    const { fixture } = await createFixtureWithProvider();

    const unauthenticatedList = await apiRequest(fixture.harness.app, "/api/providers/credentials");
    expect(unauthenticatedList.status).toBe(401);
    const unauthenticatedAdd = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      method: "POST",
      body: { provider, apiKey: secret },
    });
    expect(unauthenticatedAdd.status).toBe(401);

    const badOrigin = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      account: fixture.owner,
      method: "POST",
      body: { provider, apiKey: secret },
      origin: "https://evil.example.test",
    });
    expect(badOrigin.status).toBe(403);
    const missingOrigin = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      account: fixture.owner,
      method: "POST",
      body: { provider, apiKey: secret },
      origin: null,
    });
    expect(missingOrigin.status).toBe(403);

    const metadata = await addCredential(fixture);
    const otherList = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      account: fixture.other,
    });
    expect(providerCredentialListResponseSchema.parse(await otherList.json())).toEqual({
      credentials: [],
    });

    const { ownerResponse, otherResponse } = await expectCrossAccountForbidden({
      app: fixture.harness.app,
      owner: fixture.owner,
      other: fixture.other,
      pathname: `/api/providers/credentials/${metadata.id}/test`,
      method: "POST",
    });
    expect(ownerResponse.status).toBe(200);
    expect(otherResponse.status).toBe(403);

    const otherDelete = await apiRequest(
      fixture.harness.app,
      `/api/providers/credentials/${metadata.id}`,
      { account: fixture.other, method: "DELETE" },
    );
    expect(otherDelete.status).toBe(403);
    const stillThere = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
      account: fixture.owner,
    });
    expect(
      providerCredentialListResponseSchema.parse(await stillThere.json()).credentials,
    ).toHaveLength(1);
  });

  it("does not store or log plaintext credentials", async () => {
    const { fixture } = await createFixtureWithProvider();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );

    try {
      const metadata = await addCredential(fixture);
      const testResponse = await apiRequest(
        fixture.harness.app,
        `/api/providers/credentials/${metadata.id}/test`,
        { account: fixture.owner, method: "POST" },
      );
      expect(testResponse.status).toBe(200);
      const rotation = rotateProviderCredentials({
        db: fixture.harness.db.db,
        config: {
          ...fixture.harness.credentialConfig,
          masterKey: randomBytes(32),
          keyVersion: 2,
          previousMasterKeys: { 1: fixture.harness.credentialConfig.masterKey },
        },
      });
      expect(rotation).toEqual({ rotated: 1, unchanged: 0 });

      const rows = await fixture.harness.db.db.select().from(providerKeys);
      expect(rows[0]?.keyVersion).toBe(2);
      expect(JSON.stringify(rows)).not.toContain(secret);
      const audits = await fixture.harness.db.db.select().from(auditEvents);
      expect(JSON.stringify(audits)).not.toContain(secret);

      fixture.harness.db.sqlite.pragma("wal_checkpoint(FULL)");
      const databaseBytes = await readFile(path.join(fixture.harness.dir, "auth.sqlite"));
      expect(databaseBytes.toString("latin1")).not.toContain(secret);

      const logged = spies
        .flatMap((spy) => spy.mock.calls.flat().map((value) => String(value)))
        .join("\n");
      expect(logged).not.toContain(secret);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
