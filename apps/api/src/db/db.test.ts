import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { openAppDatabase, openDatabase } from "./index.js";
import { conversations, messages, notes, providerKeys, userSettings, users } from "./schema.js";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "refrisson-db-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe("SQLite database", () => {
  it("sets WAL, foreign keys, and busy timeout", async () => {
    const dir = await createTempDir();
    const opened = openDatabase(path.join(dir, "test.sqlite"));
    try {
      expect(opened.sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
      expect(opened.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(opened.sqlite.pragma("busy_timeout", { simple: true })).toBe(5000);
    } finally {
      opened.close();
    }
  });

  it("stores the database in a private directory with private files", async () => {
    const dir = await createTempDir();
    const databasePath = path.join(dir, "private", "test.sqlite");
    const opened = openAppDatabase({ databasePath });
    try {
      expect((await stat(path.dirname(databasePath))).mode & 0o777).toBe(0o700);
      expect((await stat(databasePath)).mode & 0o777).toBe(0o600);
    } finally {
      opened.close();
    }
  });

  it("applies the initial migration once and is idempotent", async () => {
    const dir = await createTempDir();
    const databasePath = path.join(dir, "nested", "test.sqlite");

    const first = openAppDatabase({ databasePath });
    const tableRows = first.sqlite
      .prepare("select name from sqlite_master where type = 'table' order by name")
      .all();
    const tableNames = tableRows.flatMap((row) => {
      if (row && typeof row === "object" && "name" in row && typeof row.name === "string") {
        return [row.name];
      }
      return [];
    });
    first.close();

    expect(tableNames).toContain("users");
    expect(tableNames).toContain("user_settings");
    expect(tableNames).toContain("conversations");
    expect(tableNames).toContain("messages");
    expect(tableNames).toContain("message_requests");
    expect(tableNames).toContain("message_sources");
    expect(tableNames).toContain("notes");
    expect(tableNames).toContain("memory_index");
    expect(tableNames).toContain("memory_reviews");
    expect(tableNames).toContain("provider_keys");
    expect(tableNames).toContain("push_subscriptions");
    expect(tableNames).toContain("jobs");
    expect(tableNames).toContain("audit_events");

    const second = openAppDatabase({ databasePath });
    try {
      const userCount = second.sqlite.prepare("select count(*) as count from users").get();
      expect(
        userCount && typeof userCount === "object" && "count" in userCount ? userCount.count : null,
      ).toBe(0);
    } finally {
      second.close();
    }
  });

  it("enforces foreign keys and stores nullable space ownership", async () => {
    const dir = await createTempDir();
    const opened = openAppDatabase({ databasePath: path.join(dir, "test.sqlite") });
    try {
      const now = new Date("2026-12-16T12:00:00.000Z");
      await opened.db.insert(users).values({
        id: "user-a",
        name: "User A",
        email: "a@example.test",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      await opened.db.insert(conversations).values({
        id: "conversation-a",
        userId: "user-a",
        title: "Private conversation",
        createdAt: now,
        updatedAt: now,
      });
      await opened.db.insert(messages).values({
        id: "message-a",
        conversationId: "conversation-a",
        userId: "user-a",
        role: "user",
        content: "Hello",
        createdAt: now,
        updatedAt: now,
      });
      await opened.db.insert(notes).values({
        id: "note-a",
        userId: "user-a",
        title: "Private note",
        body: "Body",
        createdAt: now,
        updatedAt: now,
      });
      await opened.db.insert(userSettings).values({
        userId: "user-a",
        timezone: "UTC",
        notificationsEnabled: false,
        notifyReplies: true,
        notifyMemoryReview: true,
        notifyWeeklyDigest: true,
        createdAt: now,
        updatedAt: now,
      });

      await opened.db.delete(users).where(eq(users.id, "user-a"));

      expect(await opened.db.select().from(conversations)).toHaveLength(0);
      expect(await opened.db.select().from(messages)).toHaveLength(0);
      expect(await opened.db.select().from(notes)).toHaveLength(0);
      expect(await opened.db.select().from(userSettings)).toHaveLength(0);
    } finally {
      opened.close();
    }
  });

  it("enforces one provider key per account and provider", async () => {
    const dir = await createTempDir();
    const opened = openAppDatabase({ databasePath: path.join(dir, "test.sqlite") });
    try {
      const now = new Date("2026-12-16T12:00:00.000Z");
      await opened.db.insert(users).values({
        id: "user-a",
        name: "User A",
        email: "a@example.test",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      const key = {
        id: "key-a",
        userId: "user-a",
        provider: "opencode-go",
        ciphertext: "ciphertext",
        nonce: "nonce",
        algorithm: "aes-256-gcm",
        lastFour: "1234",
        createdAt: now,
      };
      await opened.db.insert(providerKeys).values(key);
      await expect(
        opened.db.insert(providerKeys).values({ ...key, id: "key-b" }),
      ).rejects.toThrow();
    } finally {
      opened.close();
    }
  });
});
