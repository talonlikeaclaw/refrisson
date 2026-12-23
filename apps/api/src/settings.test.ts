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
    });

    const timezoneOnly = await requestAs(harness.app, account, "/api/settings", {
      method: "PATCH",
      body: { timezone: "America/New_York" },
    });
    expect(timezoneOnly.status).toBe(200);
    expect((await readSettings(harness, account)).timezone).toBe("America/New_York");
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
      },
    });
    expect(update.status).toBe(200);

    expect(await readSettings(harness, owner)).toMatchObject({
      name: "Owner New",
      timezone: "Asia/Tokyo",
      notifications: { enabled: true, memoryReview: false },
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
    });

    const rows = harness.db.db.select().from(userSettings).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(owner.id);
  });
});
