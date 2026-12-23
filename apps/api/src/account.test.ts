import { lstat } from "node:fs/promises";
import { accountDeleteResponseSchema } from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditEvents,
  conversations,
  invites,
  memoryIndex,
  notes,
  providerKeys,
  userSettings,
  users,
} from "./db/schema.js";
import { createInvite } from "./invites.js";
import {
  apiRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  requestAs,
} from "./test/support.js";
import { accountVaultPath } from "./vault.js";

afterEach(async () => {
  await cleanupHarnesses();
});

async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch {
    return false;
  }
}

describe("account deletion", () => {
  it("requires a session, trusted origin, and explicit confirmation", async () => {
    const fixture = await createTwoAccountFixture();
    const owner = fixture.owner;

    expect(
      (
        await apiRequest(fixture.harness.app, "/api/account", {
          method: "DELETE",
          body: { confirm: "DELETE" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await requestAs(fixture.harness.app, owner, "/api/account", {
          method: "DELETE",
          body: { confirm: "DELETE" },
          origin: "https://evil.test",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await requestAs(fixture.harness.app, owner, "/api/account", {
          method: "DELETE",
          body: { confirm: "delete" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await requestAs(fixture.harness.app, owner, "/api/account", {
          method: "DELETE",
          rawBody: "{",
        })
      ).status,
    ).toBe(400);

    expect(
      fixture.harness.db.db.select().from(users).where(eq(users.id, owner.id)).all(),
    ).toHaveLength(1);
  });

  it("deletes owner data, vault, and old audit rows while keeping another account", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner, other } = fixture;
    const app = fixture.harness.app;

    expect(
      (
        await requestAs(app, owner, "/api/memories", {
          method: "POST",
          body: { text: "Owner secret fence fact." },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await requestAs(app, owner, "/api/notes", {
          method: "POST",
          body: { title: "Owner note", body: "Owner note body." },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await requestAs(app, owner, "/api/providers/credentials", {
          method: "POST",
          body: { provider: "opencode-go", apiKey: "test-key-1234" },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await requestAs(app, owner, "/api/settings", {
          method: "PATCH",
          body: { name: "Owner changed", timezone: "Europe/Amsterdam" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await requestAs(app, owner, "/api/conversations", {
          method: "POST",
          body: { title: "Owner conversation" },
        })
      ).status,
    ).toBe(201);
    await createInvite(fixture.harness.db.db, fixture.harness.config.secret, {
      email: "guest@example.test",
      createdByUserId: owner.id,
      now: fixture.harness.clock.now,
    });
    expect(
      (
        await requestAs(app, other, "/api/memories", {
          method: "POST",
          body: { text: "Other account gate fact." },
        })
      ).status,
    ).toBe(201);

    const deletion = await requestAs(app, owner, "/api/account", {
      method: "DELETE",
      body: { confirm: "DELETE" },
    });
    expect(deletion.status).toBe(200);
    expect(accountDeleteResponseSchema.parse(await deletion.json())).toEqual({ ok: true });
    expect(
      deletion.headers.getSetCookie().some((cookie) => /session_token=.*max-age=0/i.test(cookie)),
    ).toBe(true);

    expect((await requestAs(app, owner, "/api/settings")).status).toBe(401);

    const db = fixture.harness.db.db;
    expect(db.select().from(users).where(eq(users.id, owner.id)).all()).toHaveLength(0);
    expect(db.select().from(users).where(eq(users.id, other.id)).all()).toHaveLength(1);
    expect(
      db.select().from(userSettings).where(eq(userSettings.userId, owner.id)).all(),
    ).toHaveLength(0);
    expect(
      db.select().from(memoryIndex).where(eq(memoryIndex.userId, owner.id)).all(),
    ).toHaveLength(0);
    expect(db.select().from(notes).where(eq(notes.userId, owner.id)).all()).toHaveLength(0);
    expect(
      db.select().from(providerKeys).where(eq(providerKeys.userId, owner.id)).all(),
    ).toHaveLength(0);
    expect(
      db.select().from(conversations).where(eq(conversations.userId, owner.id)).all(),
    ).toHaveLength(0);
    expect(
      db.select().from(invites).where(eq(invites.createdByUserId, owner.id)).all(),
    ).toHaveLength(0);

    const audits = db.select().from(auditEvents).all();
    expect(audits.filter((row) => row.userId === owner.id)).toHaveLength(0);
    const deletedAudits = audits.filter((row) => row.action === "account.deleted");
    expect(deletedAudits).toHaveLength(1);
    expect(deletedAudits[0]).toMatchObject({
      userId: null,
      targetType: "account",
      targetId: owner.id,
      metadataJson: "{}",
    });
    expect(audits.some((row) => row.userId === other.id && row.action === "auth.signin")).toBe(
      true,
    );
    expect(JSON.stringify(deletedAudits)).not.toContain("Owner changed");
    expect(JSON.stringify(deletedAudits)).not.toContain("guest@example.test");

    expect(await pathExists(accountVaultPath(fixture.harness.vaultRoot, owner.id))).toBe(false);
    expect(await pathExists(accountVaultPath(fixture.harness.vaultRoot, other.id))).toBe(true);

    const otherMemories = await requestAs(app, other, "/api/memories");
    expect(otherMemories.status).toBe(200);
    const otherBody = (await otherMemories.json()) as { memories: Array<{ text: string }> };
    expect(otherBody.memories.map((entry) => entry.text)).toEqual(["Other account gate fact."]);
  });
});
