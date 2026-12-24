import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  conversations,
  memoryIndex,
  messageSources,
  messages,
  noteInbox,
  notes,
  recoveryCodes,
  userSettings,
  users,
} from "./db/schema.js";
import { assertDemoSeedAllowed, DEMO_EMAIL, seedDemoData } from "./seed.js";
import { apiRequest, cleanupHarnesses, createHarness } from "./test/support.js";

afterEach(cleanupHarnesses);

describe("seed demo mode", () => {
  it("seeds an account, related rows, vault files, and a working recovery sign-in", async () => {
    const center = await createHarness();
    const result = await seedDemoData({
      db: center.db.db,
      vaultRoot: center.vaultRoot,
      secret: center.config.secret,
      now: center.clock.now,
    });

    expect(result.email).toBe(DEMO_EMAIL);
    expect(result.memories).toBe(3);
    expect(result.notes).toBe(2);
    expect(result.conversations).toBe(2);

    const userRows = await center.db.db.select().from(users);
    expect(userRows).toHaveLength(1);
    expect(userRows[0]).toMatchObject({
      id: result.userId,
      email: DEMO_EMAIL,
      name: "Demo Account",
    });
    expect(await center.db.db.select().from(userSettings)).toHaveLength(1);
    expect(await center.db.db.select().from(conversations)).toHaveLength(2);
    expect(await center.db.db.select().from(messages)).toHaveLength(4);
    expect(await center.db.db.select().from(messageSources)).toHaveLength(3);
    expect(await center.db.db.select().from(memoryIndex)).toHaveLength(3);
    expect(await center.db.db.select().from(notes)).toHaveLength(2);
    expect(await center.db.db.select().from(noteInbox)).toHaveLength(1);
    expect(await center.db.db.select().from(recoveryCodes)).toHaveLength(1);

    const vault = path.join(center.vaultRoot, result.userId);
    expect(await readFile(path.join(vault, "MEMORY.md"), "utf8")).toContain(
      "The garden fence paint is sage green.",
    );
    expect(await readdir(path.join(vault, "notes"))).toEqual(
      expect.arrayContaining(["demo-note-garden-plan.md", "demo-note-reading-list.md"]),
    );

    const verify = await apiRequest(center.app, "/api/auth/recovery-codes/verify", {
      method: "POST",
      body: { email: DEMO_EMAIL, code: result.recoveryCode },
    });
    expect(verify.status).toBe(200);
    const cookie = verify.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .filter((value): value is string => Boolean(value))
      .join("; ");

    const notesResponse = await apiRequest(center.app, "/api/notes", { cookie });
    expect(notesResponse.status).toBe(200);
    expect(await notesResponse.json()).toMatchObject({
      notes: expect.arrayContaining([
        expect.objectContaining({ id: "demo-note-garden-plan", title: "Garden plan" }),
      ]),
    });

    const memoryResponse = await apiRequest(center.app, "/api/memories", { cookie });
    expect(memoryResponse.status).toBe(200);
    expect(await memoryResponse.json()).toMatchObject({
      memories: expect.arrayContaining([
        expect.objectContaining({ id: "demo-memory-fence-paint" }),
      ]),
    });

    const reuse = await apiRequest(center.app, "/api/auth/recovery-codes/verify", {
      method: "POST",
      body: { email: DEMO_EMAIL, code: result.recoveryCode },
    });
    expect(reuse.status).toBe(401);
  });

  it("resets the demo account without duplicate rows or files", async () => {
    const center = await createHarness();
    const first = await seedDemoData({
      db: center.db.db,
      vaultRoot: center.vaultRoot,
      secret: center.config.secret,
      now: center.clock.now,
    });
    const second = await seedDemoData({
      db: center.db.db,
      vaultRoot: center.vaultRoot,
      secret: center.config.secret,
      now: center.clock.now,
    });

    expect(second.userId).not.toBe(first.userId);
    expect(await center.db.db.select().from(users)).toHaveLength(1);
    expect(await center.db.db.select().from(conversations)).toHaveLength(2);
    expect(await center.db.db.select().from(messages)).toHaveLength(4);
    expect(await center.db.db.select().from(memoryIndex)).toHaveLength(3);
    expect(await center.db.db.select().from(notes)).toHaveLength(2);
    expect(await center.db.db.select().from(noteInbox)).toHaveLength(1);
    expect(await center.db.db.select().from(recoveryCodes)).toHaveLength(1);

    const user = (await center.db.db.select().from(users).where(eq(users.email, DEMO_EMAIL)))[0];
    expect(user?.id).toBe(second.userId);
    expect(await readdir(path.join(center.vaultRoot, second.userId, "notes"))).toHaveLength(2);

    const oldCode = await apiRequest(center.app, "/api/auth/recovery-codes/verify", {
      method: "POST",
      body: { email: DEMO_EMAIL, code: first.recoveryCode },
    });
    expect(oldCode.status).toBe(401);
  });

  it("blocks production seeding unless demo mode is enabled", () => {
    expect(() => assertDemoSeedAllowed({ NODE_ENV: "development" })).not.toThrow();
    expect(() => assertDemoSeedAllowed({ NODE_ENV: "production" })).toThrow("ENABLE_DEMO=true");
    expect(() =>
      assertDemoSeedAllowed({ NODE_ENV: "production", ENABLE_DEMO: "true" }),
    ).not.toThrow();
  });
});
