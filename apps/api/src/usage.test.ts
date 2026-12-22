import { randomBytes, randomUUID } from "node:crypto";
import { usageSummaryResponseSchema } from "@refrisson/shared";
import { afterEach, describe, expect, it } from "vitest";
import { loadUsageConfig } from "./config.js";
import {
  conversations,
  messageRequests,
  messages,
  providerKeys,
  usageEvents,
} from "./db/schema.js";
import { createAssistantSession } from "./provider-call.js";
import {
  closeMockProviders,
  type MockProvider,
  startMockProvider,
  streamText,
} from "./test/fake-provider.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
  type TestAccount,
  type TwoAccountFixture,
} from "./test/support.js";
import { getMonthlyUsage, recordUsage, usageMonthRange } from "./usage.js";

const provider = "opencode-go";
const model = "deepseek-v4.1-flash";
const ownerSecret = `test-owner-${randomBytes(12).toString("hex")}`;
const otherSecret = `test-other-${randomBytes(12).toString("hex")}`;

async function storeCredential(
  fixture: TwoAccountFixture,
  account: TestAccount,
  apiKey: string,
  providerName = provider,
): Promise<void> {
  const response = await apiRequest(fixture.harness.app, "/api/providers/credentials", {
    account,
    method: "POST",
    body: { provider: providerName, apiKey },
  });
  expect(response.status).toBe(201);
}

async function createConversation(
  fixture: TwoAccountFixture,
  account: TestAccount,
): Promise<string> {
  const response = await requestAs(fixture.harness.app, account, "/api/conversations", {
    method: "POST",
    body: {},
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { id: string };
  return body.id;
}

afterEach(async () => {
  await closeMockProviders();
  await cleanupHarnesses();
});

describe("usage configuration", () => {
  it("disables caps by default and accepts global and per-provider positive integers", () => {
    expect(loadUsageConfig({})).toEqual({
      monthlyCapTokens: null,
      providerMonthlyCapTokens: {},
    });
    expect(loadUsageConfig({ MONTHLY_USAGE_CAP_TOKENS: " 500 " })).toEqual({
      monthlyCapTokens: 500,
      providerMonthlyCapTokens: {},
    });
    expect(
      loadUsageConfig({
        PROVIDER_MONTHLY_USAGE_CAP_TOKENS: '{"opencode-go":500,"opencode-zen":250}',
      }),
    ).toEqual({
      monthlyCapTokens: null,
      providerMonthlyCapTokens: { "opencode-go": 500, "opencode-zen": 250 },
    });
  });

  it.each(["0", "-1", "1.5", "abc", "9007199254740992"])(
    "rejects invalid monthly cap value %s",
    (value) => {
      expect(() => loadUsageConfig({ MONTHLY_USAGE_CAP_TOKENS: value })).toThrow(
        "MONTHLY_USAGE_CAP_TOKENS must be a positive integer",
      );
    },
  );

  it.each([
    ["{", "PROVIDER_MONTHLY_USAGE_CAP_TOKENS must be a JSON object"],
    ["[]", "PROVIDER_MONTHLY_USAGE_CAP_TOKENS must be a JSON object"],
    ['{"BAD":100}', "PROVIDER_MONTHLY_USAGE_CAP_TOKENS has an invalid provider name: BAD"],
    [
      '{"opencode-go":0}',
      "PROVIDER_MONTHLY_USAGE_CAP_TOKENS entry for opencode-go must be a positive integer",
    ],
    [
      '{"opencode-go":-1}',
      "PROVIDER_MONTHLY_USAGE_CAP_TOKENS entry for opencode-go must be a positive integer",
    ],
    [
      '{"opencode-go":1.5}',
      "PROVIDER_MONTHLY_USAGE_CAP_TOKENS entry for opencode-go must be a positive integer",
    ],
    [
      '{"opencode-go":"100"}',
      "PROVIDER_MONTHLY_USAGE_CAP_TOKENS entry for opencode-go must be a positive integer",
    ],
    [
      '{"opencode-go":9007199254740992}',
      "PROVIDER_MONTHLY_USAGE_CAP_TOKENS entry for opencode-go must be a positive integer",
    ],
  ])("rejects invalid provider cap config %s", (raw, message) => {
    expect(() => loadUsageConfig({ PROVIDER_MONTHLY_USAGE_CAP_TOKENS: raw })).toThrow(message);
  });
});

describe("usage API", () => {
  it("sums only the caller's current UTC month and reports cap status", async () => {
    const fixture = await createTwoAccountFixture({ usageConfig: { monthlyCapTokens: 200 } });
    const { owner, other } = fixture;
    const now = new Date("2026-12-15T12:00:00.000Z");
    fixture.harness.clock.now = now;

    recordUsage(fixture.harness.db.db, {
      userId: owner.id,
      provider,
      model,
      inputTokens: 900,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 1000,
      costUsd: 0,
      createdAt: new Date("2026-11-30T23:59:59.000Z"),
    });
    recordUsage(fixture.harness.db.db, {
      userId: owner.id,
      provider,
      model,
      inputTokens: 70,
      outputTokens: 30,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 100,
      costUsd: 0.001,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    });
    recordUsage(fixture.harness.db.db, {
      userId: owner.id,
      provider,
      model,
      inputTokens: 30,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 50,
      costUsd: 0.0005,
      createdAt: now,
    });
    recordUsage(fixture.harness.db.db, {
      userId: other.id,
      provider,
      model,
      inputTokens: 500,
      outputTokens: 400,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 900,
      costUsd: 0.01,
      createdAt: now,
    });

    const unauthorized = await apiRequest(fixture.harness.app, "/api/usage");
    expect(unauthorized.status).toBe(401);

    const response = await requestAs(fixture.harness.app, owner, "/api/usage");
    expect(response.status).toBe(200);
    const body = usageSummaryResponseSchema.parse(await response.json());
    expect(body.usage).toEqual({
      month: "2026-12",
      calls: 2,
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 150,
      costUsd: 0.0015,
      monthlyCapTokens: 200,
      remainingTokens: 50,
      capReached: false,
      providers: [
        {
          provider,
          calls: 2,
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 150,
          costUsd: 0.0015,
          monthlyCapTokens: null,
          remainingTokens: null,
          capReached: false,
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain(ownerSecret);
    expect(JSON.stringify(body)).not.toContain(otherSecret);

    const otherResponse = await requestAs(fixture.harness.app, other, "/api/usage");
    const otherBody = usageSummaryResponseSchema.parse(await otherResponse.json());
    expect(otherBody.usage.totalTokens).toBe(900);
    expect(otherBody.usage.capReached).toBe(true);
    expect(otherBody.usage.remainingTokens).toBe(0);

    const computed = getMonthlyUsage(fixture.harness.db.db, owner.id, now, {
      monthlyCapTokens: 100,
      providerMonthlyCapTokens: {},
    });
    expect(computed.capReached).toBe(true);
    expect(computed.remainingTokens).toBe(0);
    expect(usageMonthRange(now)).toMatchObject({ month: "2026-12" });
  });

  it("reports provider breakdown and per-provider cap status for used and configured providers", async () => {
    const unusedProvider = "unused-provider";
    const fixture = await createTwoAccountFixture({
      usageConfig: {
        monthlyCapTokens: 500,
        providerMonthlyCapTokens: {
          [provider]: 100,
          "opencode-zen": 50,
          [unusedProvider]: 300,
        },
      },
    });
    const { owner } = fixture;
    const now = new Date("2026-12-15T12:00:00.000Z");
    fixture.harness.clock.now = now;

    recordUsage(fixture.harness.db.db, {
      userId: owner.id,
      provider,
      model,
      inputTokens: 80,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 100,
      costUsd: 0.002,
      createdAt: now,
    });
    recordUsage(fixture.harness.db.db, {
      userId: owner.id,
      provider: "opencode-zen",
      model: "zen-model",
      inputTokens: 15,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 20,
      costUsd: 0.0005,
      createdAt: now,
    });

    const response = await requestAs(fixture.harness.app, owner, "/api/usage");
    expect(response.status).toBe(200);
    const body = usageSummaryResponseSchema.parse(await response.json());
    expect(body.usage).toMatchObject({
      month: "2026-12",
      calls: 2,
      totalTokens: 120,
      costUsd: 0.0025,
      monthlyCapTokens: 500,
      remainingTokens: 380,
      capReached: false,
    });
    expect(body.usage.providers).toEqual([
      {
        provider,
        calls: 1,
        inputTokens: 80,
        outputTokens: 20,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 100,
        costUsd: 0.002,
        monthlyCapTokens: 100,
        remainingTokens: 0,
        capReached: true,
      },
      {
        provider: "opencode-zen",
        calls: 1,
        inputTokens: 15,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 20,
        costUsd: 0.0005,
        monthlyCapTokens: 50,
        remainingTokens: 30,
        capReached: false,
      },
      {
        provider: unusedProvider,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        monthlyCapTokens: 300,
        remainingTokens: 300,
        capReached: false,
      },
    ]);
  });
});

describe("provider usage tracking and cap", () => {
  it("records usage for a session run and blocks the next call at the cap", async () => {
    const mock: MockProvider = await startMockProvider((request, response) => {
      const secret = request.authorization === `Bearer ${ownerSecret}` ? ownerSecret : otherSecret;
      expect(request.authorization).toBe(`Bearer ${secret}`);
      streamText(response, ["Metered reply."], model, {
        promptTokens: 120,
        completionTokens: 40,
      });
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
      usageConfig: { monthlyCapTokens: 160 },
    });
    const { owner, other } = fixture;
    const now = new Date("2026-12-15T12:00:00.000Z");
    fixture.harness.clock.now = now;
    await storeCredential(fixture, owner, ownerSecret);
    await storeCredential(fixture, other, otherSecret);

    const session = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      usageConfig: fixture.harness.usageConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
      now: () => fixture.harness.clock.now,
    });
    await session.run("Meter this reply", () => undefined);
    await session.dispose();

    const rows = fixture.harness.db.db.select().from(usageEvents).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: owner.id,
      provider,
      model,
      inputTokens: 120,
      outputTokens: 40,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 160,
    });
    expect(rows[0]?.costUsd).toBeGreaterThanOrEqual(0);
    expect(rows[0]?.createdAt).toEqual(now);
    expect(JSON.stringify(rows)).not.toContain(ownerSecret);

    const credentialBefore = fixture.harness.db.db
      .select({ lastUsedAt: providerKeys.lastUsedAt })
      .from(providerKeys)
      .all();
    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: fixture.harness.credentialConfig,
        usageConfig: fixture.harness.usageConfig,
        vaultRoot: fixture.harness.vaultRoot,
        userId: owner.id,
        now: () => fixture.harness.clock.now,
      }),
    ).rejects.toMatchObject({ code: "USAGE_CAP_REACHED" });
    expect(mock.requests).toHaveLength(1);
    expect(
      fixture.harness.db.db
        .select({ lastUsedAt: providerKeys.lastUsedAt })
        .from(providerKeys)
        .all(),
    ).toEqual(credentialBefore);

    const otherSession = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      usageConfig: fixture.harness.usageConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: other.id,
      now: () => fixture.harness.clock.now,
    });
    await otherSession.run("Other account reply", () => undefined);
    await otherSession.dispose();
    expect(mock.requests).toHaveLength(2);
    expect(fixture.harness.db.db.select().from(usageEvents).all()).toHaveLength(2);
  });

  it("applies provider caps independently and the global cap across providers", async () => {
    const secondProvider = "opencode-zen";
    const mock: MockProvider = await startMockProvider((request, response) => {
      expect(request.authorization).toBe(`Bearer ${ownerSecret}`);
      streamText(response, ["Metered reply."], model, {
        promptTokens: 120,
        completionTokens: 40,
      });
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: {
        providerBaseUrls: {
          [provider]: mock.baseUrl,
          [secondProvider]: mock.baseUrl,
        },
      },
      usageConfig: {
        monthlyCapTokens: 300,
        providerMonthlyCapTokens: { [provider]: 160, [secondProvider]: 500 },
      },
    });
    const { owner } = fixture;
    const now = new Date("2026-12-15T12:00:00.000Z");
    fixture.harness.clock.now = now;
    await storeCredential(fixture, owner, ownerSecret, provider);
    await storeCredential(fixture, owner, ownerSecret, secondProvider);

    const firstSession = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      usageConfig: fixture.harness.usageConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
      now: () => fixture.harness.clock.now,
    });
    await firstSession.run("Meter this reply", () => undefined);
    await firstSession.dispose();
    expect(mock.requests).toHaveLength(1);

    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: fixture.harness.credentialConfig,
        usageConfig: fixture.harness.usageConfig,
        vaultRoot: fixture.harness.vaultRoot,
        userId: owner.id,
        now: () => fixture.harness.clock.now,
      }),
    ).rejects.toMatchObject({
      code: "USAGE_CAP_REACHED",
      message: `Monthly usage cap reached for provider ${provider}`,
    });
    expect(mock.requests).toHaveLength(1);

    const secondSession = await createAssistantSession({
      db: fixture.harness.db.db,
      credentialConfig: fixture.harness.credentialConfig,
      usageConfig: fixture.harness.usageConfig,
      vaultRoot: fixture.harness.vaultRoot,
      userId: owner.id,
      provider: secondProvider,
      now: () => fixture.harness.clock.now,
    });
    await secondSession.run("Meter this reply on the second provider", () => undefined);
    await secondSession.dispose();
    expect(mock.requests).toHaveLength(2);
    expect(fixture.harness.db.db.select().from(usageEvents).all()).toHaveLength(2);

    await expect(
      createAssistantSession({
        db: fixture.harness.db.db,
        credentialConfig: fixture.harness.credentialConfig,
        usageConfig: fixture.harness.usageConfig,
        vaultRoot: fixture.harness.vaultRoot,
        userId: owner.id,
        provider: secondProvider,
        now: () => fixture.harness.clock.now,
      }),
    ).rejects.toMatchObject({
      code: "USAGE_CAP_REACHED",
      message: "Monthly usage cap reached for this account",
    });
    expect(mock.requests).toHaveLength(2);
  });

  it("blocks a capped conversation send before storing messages or calling the provider", async () => {
    const mock = await startMockProvider((_request, response) => {
      streamText(response, ["Unexpected reply."]);
    });
    const fixture = await createTwoAccountFixture({
      credentialConfig: { providerBaseUrls: { [provider]: mock.baseUrl } },
      usageConfig: { monthlyCapTokens: 100 },
    });
    const { owner } = fixture;
    const now = new Date("2026-12-15T12:00:00.000Z");
    fixture.harness.clock.now = now;
    await storeCredential(fixture, owner, ownerSecret);
    const conversationId = await createConversation(fixture, owner);

    recordUsage(fixture.harness.db.db, {
      userId: owner.id,
      provider,
      model,
      inputTokens: 60,
      outputTokens: 40,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 100,
      costUsd: 0,
      createdAt: now,
    });

    const response = await requestAs(
      fixture.harness.app,
      owner,
      `/api/conversations/${conversationId}/messages`,
      {
        method: "POST",
        headers: { "idempotency-key": randomUUID() },
        body: { content: "Blocked by cap" },
      },
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Monthly usage cap reached for this account",
      code: "USAGE_CAP_REACHED",
    });
    expect(mock.requests).toHaveLength(0);
    expect(fixture.harness.db.db.select().from(messages).all()).toHaveLength(0);
    expect(fixture.harness.db.db.select().from(messageRequests).all()).toHaveLength(0);
    expect(fixture.harness.db.db.select().from(conversations).all()).toHaveLength(1);
  });
});
