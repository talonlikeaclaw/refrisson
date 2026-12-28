import { accountSettingsResponseSchema } from "@refrisson/shared";
import { afterEach, describe, expect, it } from "vitest";
import { userSettings } from "./db/schema.js";
import {
  apiRequest,
  authRequest,
  cleanupHarnesses,
  createHarness,
  createTwoAccountFixture,
  registerTestAccount,
  requestAs,
} from "./test/support.js";

afterEach(cleanupHarnesses);

async function readSettings(
  harness: Awaited<ReturnType<typeof createHarness>>,
  account: Awaited<ReturnType<typeof registerTestAccount>>,
) {
  const response = await requestAs(harness.app, account, "/api/settings");
  expect(response.status).toBe(200);
  return accountSettingsResponseSchema.parse(await response.json()).settings;
}

describe("settings API", () => {
  it("requires a session and returns default settings for a new account", async () => {
    const harness = await createHarness();
    expect((await harness.app.request("/api/settings")).status).toBe(401);

    const account = await registerTestAccount(harness, {
      email: "person@example.test",
      name: "Person",
    });
    expect(await readSettings(harness, account)).toEqual({
      name: "Person",
      email: "person@example.test",
      timezone: "UTC",
      notifications: {
        enabled: false,
        replies: true,
        memoryReview: true,
        weeklyDigest: true,
      },
      composerControls: "simple",
      webDomains: { mode: "any", allow: [], block: [] },
      defaultProvider: harness.credentialConfig.defaultProvider,
      defaultModel: harness.credentialConfig.defaultModel,
      thinkingLevel: null,
      roleModels: {
        chat: { provider: null, model: null, thinkingLevel: null },
        planning: { provider: null, model: null, thinkingLevel: null },
        skills: { provider: null, model: null, thinkingLevel: null },
        support: { provider: null, model: null, thinkingLevel: null },
      },
    });
  });

  it("updates profile, time zone, and notification preferences without clobbering fields", async () => {
    const harness = await createHarness();
    const account = await registerTestAccount(harness, {
      email: "person@example.test",
      name: "Person",
    });

    const updated = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: {
        name: "  Sam  ",
        timezone: "Europe/Amsterdam",
        notifications: { enabled: true, weeklyDigest: false },
      },
    });
    expect(updated.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await updated.json()).settings).toEqual({
      name: "Sam",
      email: "person@example.test",
      timezone: "Europe/Amsterdam",
      notifications: {
        enabled: true,
        replies: true,
        memoryReview: true,
        weeklyDigest: false,
      },
      composerControls: "simple",
      webDomains: { mode: "any", allow: [], block: [] },
      defaultProvider: harness.credentialConfig.defaultProvider,
      defaultModel: harness.credentialConfig.defaultModel,
      thinkingLevel: null,
      roleModels: {
        chat: { provider: null, model: null, thinkingLevel: null },
        planning: { provider: null, model: null, thinkingLevel: null },
        skills: { provider: null, model: null, thinkingLevel: null },
        support: { provider: null, model: null, thinkingLevel: null },
      },
    });

    const session = await authRequest(harness.app, "/get-session", { cookie: account.cookie });
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { name: "Sam" } });

    const partial = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: { notifications: { replies: false } },
    });
    expect(partial.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await partial.json()).settings).toEqual({
      name: "Sam",
      email: "person@example.test",
      timezone: "Europe/Amsterdam",
      notifications: {
        enabled: true,
        replies: false,
        memoryReview: true,
        weeklyDigest: false,
      },
      composerControls: "simple",
      webDomains: { mode: "any", allow: [], block: [] },
      defaultProvider: harness.credentialConfig.defaultProvider,
      defaultModel: harness.credentialConfig.defaultModel,
      thinkingLevel: null,
      roleModels: {
        chat: { provider: null, model: null, thinkingLevel: null },
        planning: { provider: null, model: null, thinkingLevel: null },
        skills: { provider: null, model: null, thinkingLevel: null },
        support: { provider: null, model: null, thinkingLevel: null },
      },
    });

    const timezoneOnly = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: { timezone: "America/New_York" },
    });
    expect(timezoneOnly.status).toBe(200);
    expect((await readSettings(harness, account)).timezone).toBe("America/New_York");

    const thinking = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: { thinkingLevel: "high" },
    });
    expect(thinking.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await thinking.json()).settings).toMatchObject({
      thinkingLevel: "high",
    });

    const thinkingCleared = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: { thinkingLevel: null },
    });
    expect(thinkingCleared.status).toBe(200);
    expect(
      accountSettingsResponseSchema.parse(await thinkingCleared.json()).settings,
    ).toMatchObject({ thinkingLevel: null });
  });

  it("rejects invalid settings, malformed JSON, and untrusted origins", async () => {
    const harness = await createHarness();
    const account = await registerTestAccount(harness, {
      email: "person@example.test",
      name: "Person",
    });

    const unauthorized = await apiRequest(harness.app, "/api/settings", {
      method: "PATCH",
      body: { timezone: "UTC" },
    });
    expect(unauthorized.status).toBe(401);

    const badOrigin = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      origin: "https://evil.example.test",
      body: { timezone: "UTC" },
    });
    expect(badOrigin.status).toBe(403);

    const missingOrigin = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      origin: null,
      body: { timezone: "UTC" },
    });
    expect(missingOrigin.status).toBe(403);

    const malformed = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      rawBody: "{",
    });
    expect(malformed.status).toBe(400);

    for (const body of [
      {},
      { notifications: {} },
      { name: "   " },
      { timezone: "Mars/Olympus" },
      { timezone: "+02:00" },
      { notifications: { enabled: "yes" } },
      { thinkingLevel: "extreme" },
    ]) {
      const response = await requestAs(harness.app, account, "/api/settings", {
        method: "PATCH",
        body,
      });
      expect(response.status).toBe(400);
    }

    expect(await readSettings(harness, account)).toMatchObject({
      name: "Person",
      timezone: "UTC",
      notifications: { enabled: false },
    });
  });

  it("isolates settings between accounts and cascades deletion", async () => {
    const fixture = await createTwoAccountFixture();
    const { harness, owner, other } = fixture;

    const update = await requestAs(harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: {
        name: "Owner New",
        timezone: "Asia/Tokyo",
        notifications: { enabled: true, memoryReview: false },
        defaultProvider: "opencode-go",
        defaultModel: "deepseek-v4-pro",
      },
    });
    expect(update.status).toBe(200);

    expect(await readSettings(harness, owner)).toMatchObject({
      name: "Owner New",
      timezone: "Asia/Tokyo",
      notifications: { enabled: true, memoryReview: false },
      defaultProvider: "opencode-go",
      defaultModel: "deepseek-v4-pro",
    });
    expect(await readSettings(harness, other)).toEqual({
      name: "Other",
      email: "other@example.test",
      timezone: "UTC",
      notifications: {
        enabled: false,
        replies: true,
        memoryReview: true,
        weeklyDigest: true,
      },
      composerControls: "simple",
      webDomains: { mode: "any", allow: [], block: [] },
      defaultProvider: harness.credentialConfig.defaultProvider,
      defaultModel: harness.credentialConfig.defaultModel,
      thinkingLevel: null,
      roleModels: {
        chat: { provider: null, model: null, thinkingLevel: null },
        planning: { provider: null, model: null, thinkingLevel: null },
        skills: { provider: null, model: null, thinkingLevel: null },
        support: { provider: null, model: null, thinkingLevel: null },
      },
    });

    const rows = harness.db.db.select().from(userSettings).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(owner.id);
  });

  it("saves a valid default model pair and rejects unavailable selections", async () => {
    const harness = await createHarness({
      credentialConfig: { defaultProvider: "opencode-go", defaultModel: "deepseek-v4.1-flash" },
    });
    const account = await registerTestAccount(harness, {
      email: "person@example.test",
      name: "Person",
    });

    const saved = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: { defaultProvider: "opencode-go", defaultModel: "deepseek-v4-pro" },
    });
    expect(saved.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await saved.json()).settings).toMatchObject({
      defaultProvider: "opencode-go",
      defaultModel: "deepseek-v4-pro",
    });

    const timezoneOnly = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: { timezone: "Asia/Tokyo" },
    });
    expect(timezoneOnly.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await timezoneOnly.json()).settings).toMatchObject({
      timezone: "Asia/Tokyo",
      defaultProvider: "opencode-go",
      defaultModel: "deepseek-v4-pro",
    });

    for (const [body, code] of [
      [{ defaultProvider: "opencode-go" }, undefined],
      [{ defaultModel: "deepseek-v4-pro" }, undefined],
      [{ defaultProvider: "opencode-go", defaultModel: "missing-model" }, "MODEL_NOT_FOUND"],
      [
        { defaultProvider: "missing-provider", defaultModel: "deepseek-v4-pro" },
        "INVALID_CONFIGURATION",
      ],
    ] as const) {
      const response = await requestAs(harness.app, account, "/api/settings", {
        method: "PATCH",
        body,
      });
      expect(response.status).toBe(400);
      if (code) expect(await response.json()).toMatchObject({ code });
    }

    expect(await readSettings(harness, account)).toMatchObject({
      timezone: "Asia/Tokyo",
      defaultProvider: "opencode-go",
      defaultModel: "deepseek-v4-pro",
    });
  });

  it("saves per-role model settings, merges partial updates, and isolates accounts", async () => {
    const fixture = await createTwoAccountFixture();
    const { harness, owner, other } = fixture;

    const saved = await requestAs(harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: {
        roleModels: {
          planning: { provider: "opencode-go", model: "deepseek-v4-pro", thinkingLevel: "high" },
          support: { thinkingLevel: "low" },
        },
      },
    });
    expect(saved.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await saved.json()).settings.roleModels).toEqual({
      chat: { provider: null, model: null, thinkingLevel: null },
      planning: { provider: "opencode-go", model: "deepseek-v4-pro", thinkingLevel: "high" },
      skills: { provider: null, model: null, thinkingLevel: null },
      support: { provider: null, model: null, thinkingLevel: "low" },
    });

    const merged = await requestAs(harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: {
        roleModels: {
          planning: { thinkingLevel: null },
          skills: { provider: "opencode-go", model: "deepseek-v4-pro" },
        },
      },
    });
    expect(merged.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await merged.json()).settings.roleModels).toEqual({
      chat: { provider: null, model: null, thinkingLevel: null },
      planning: { provider: "opencode-go", model: "deepseek-v4-pro", thinkingLevel: null },
      skills: { provider: "opencode-go", model: "deepseek-v4-pro", thinkingLevel: null },
      support: { provider: null, model: null, thinkingLevel: "low" },
    });

    const cleared = await requestAs(harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: { roleModels: { planning: { provider: null, model: null } } },
    });
    expect(cleared.status).toBe(200);
    expect(
      accountSettingsResponseSchema.parse(await cleared.json()).settings.roleModels,
    ).toMatchObject({
      planning: { provider: null, model: null, thinkingLevel: null },
    });

    expect((await readSettings(harness, owner)).roleModels.support).toEqual({
      provider: null,
      model: null,
      thinkingLevel: "low",
    });
    expect((await readSettings(harness, other)).roleModels).toEqual({
      chat: { provider: null, model: null, thinkingLevel: null },
      planning: { provider: null, model: null, thinkingLevel: null },
      skills: { provider: null, model: null, thinkingLevel: null },
      support: { provider: null, model: null, thinkingLevel: null },
    });
    expect(
      (
        await requestAs(harness.app, owner, "/api/settings", {
          method: "PATCH",
          body: { roleModels: { planning: { thinkingLevel: "low" } } },
        })
      ).status,
    ).toBe(200);
    expect((await readSettings(harness, other)).roleModels.planning.thinkingLevel).toBeNull();

    for (const [body, code] of [
      [{ roleModels: {} }, undefined],
      [
        { roleModels: { unknown: { provider: "opencode-go", model: "deepseek-v4-pro" } } },
        undefined,
      ],
      [{ roleModels: { planning: { provider: "opencode-go" } } }, undefined],
      [{ roleModels: { planning: { thinkingLevel: "extreme" } } }, undefined],
      [
        { roleModels: { planning: { provider: "opencode-go", model: "missing-model" } } },
        "MODEL_NOT_FOUND",
      ],
      [
        { roleModels: { planning: { provider: "missing-provider", model: "deepseek-v4-pro" } } },
        "INVALID_CONFIGURATION",
      ],
    ] as const) {
      const response = await requestAs(harness.app, owner, "/api/settings", {
        method: "PATCH",
        body,
      });
      expect(response.status).toBe(400);
      if (code) expect(await response.json()).toMatchObject({ code });
    }
  });

  it("saves normalized web domain rules per account and rejects invalid policies", async () => {
    const fixture = await createTwoAccountFixture();
    const { harness, owner, other } = fixture;

    const saved = await requestAs(harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: {
        webDomains: {
          mode: "allowlist",
          allow: [" Example.COM. ", "docs.example.com", "example.com"],
          block: [" Ads.Example.com "],
        },
      },
    });
    expect(saved.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await saved.json()).settings.webDomains).toEqual({
      mode: "allowlist",
      allow: ["example.com", "docs.example.com"],
      block: ["ads.example.com"],
    });
    expect((await readSettings(harness, owner)).webDomains).toEqual({
      mode: "allowlist",
      allow: ["example.com", "docs.example.com"],
      block: ["ads.example.com"],
    });
    expect((await readSettings(harness, other)).webDomains).toEqual({
      mode: "any",
      allow: [],
      block: [],
    });

    const otherSave = await requestAs(harness.app, other, "/api/settings", {
      method: "PATCH",
      body: { webDomains: { mode: "any", allow: [], block: ["other.test"] } },
    });
    expect(otherSave.status).toBe(200);
    expect((await readSettings(harness, owner)).webDomains.block).toEqual(["ads.example.com"]);
    expect((await readSettings(harness, other)).webDomains.block).toEqual(["other.test"]);

    for (const webDomains of [
      { mode: "allowlist", allow: [], block: [] },
      { mode: "any", allow: ["https://example.com/path"], block: [] },
      { mode: "any", allow: [], block: ["bad domain"] },
      { mode: "unknown", allow: [], block: [] },
      { mode: "any", allow: "example.com", block: [] },
    ]) {
      const response = await requestAs(harness.app, owner, "/api/settings", {
        method: "PATCH",
        body: { webDomains },
      });
      expect(response.status).toBe(400);
    }
    expect((await readSettings(harness, owner)).webDomains.mode).toBe("allowlist");
  });

  it("saves composer controls per account and rejects invalid values", async () => {
    const { harness, owner, other } = await createTwoAccountFixture();
    const saved = await requestAs(harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: { composerControls: "detailed" },
    });
    expect(saved.status).toBe(200);
    expect(accountSettingsResponseSchema.parse(await saved.json()).settings.composerControls).toBe(
      "detailed",
    );
    expect((await readSettings(harness, owner)).composerControls).toBe("detailed");
    expect((await readSettings(harness, other)).composerControls).toBe("simple");
    const invalid = await requestAs(harness.app, owner, "/api/settings", {
      method: "PATCH",
      body: { composerControls: "compact" },
    });
    expect(invalid.status).toBe(400);
    expect((await readSettings(harness, owner)).composerControls).toBe("detailed");
  });
});
