import { randomBytes, randomUUID } from "node:crypto";
import { auditListResponseSchema } from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { auditEvents } from "./db/schema.js";
import { cleanupHarnesses, createTwoAccountFixture, requestAs } from "./test/support.js";

const provider = "opencode-go";
const credentialSecret = `test-audit-${randomBytes(12).toString("hex")}`;
const memoryText = "The spare key hides under the blue pot.";

afterEach(async () => {
  await cleanupHarnesses();
});

describe("audit API", () => {
  it("lists only own events newest first with parsed metadata and no memory text", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner, other } = fixture;

    fixture.harness.clock.now = new Date("2026-12-19T11:00:00.000Z");
    fixture.harness.db.db
      .insert(auditEvents)
      .values({
        id: randomUUID(),
        userId: owner.id,
        action: "test.malformed",
        targetType: null,
        targetId: null,
        metadataJson: "{not-json",
        createdAt: fixture.harness.clock.now,
      })
      .run();

    fixture.harness.clock.now = new Date("2026-12-19T12:00:00.000Z");
    const createResponse = await requestAs(fixture.harness.app, owner, "/api/memories", {
      method: "POST",
      body: { text: memoryText },
    });
    expect(createResponse.status).toBe(201);
    const memory = (await createResponse.json()) as { id: string };

    fixture.harness.clock.now = new Date("2026-12-19T12:01:00.000Z");
    expect(
      (
        await requestAs(fixture.harness.app, owner, `/api/memories/${memory.id}`, {
          method: "PATCH",
          body: { text: "The spare key hides under the red pot." },
        })
      ).status,
    ).toBe(200);

    fixture.harness.clock.now = new Date("2026-12-19T12:02:00.000Z");
    expect(
      (
        await requestAs(fixture.harness.app, owner, `/api/memories/${memory.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);

    fixture.harness.clock.now = new Date("2026-12-19T12:03:00.000Z");
    expect(
      (
        await requestAs(fixture.harness.app, owner, `/api/memories/${memory.id}/forget`, {
          method: "POST",
        })
      ).status,
    ).toBe(200);

    fixture.harness.clock.now = new Date("2026-12-19T12:04:00.000Z");
    expect(
      (
        await requestAs(fixture.harness.app, owner, "/api/providers/credentials", {
          method: "POST",
          body: { provider, apiKey: credentialSecret },
        })
      ).status,
    ).toBe(201);

    fixture.harness.clock.now = new Date("2026-12-19T12:05:00.000Z");
    const otherCreate = await requestAs(fixture.harness.app, other, "/api/memories", {
      method: "POST",
      body: { text: "Other account memory." },
    });
    expect(otherCreate.status).toBe(201);
    const otherMemory = (await otherCreate.json()) as { id: string };
    expect(
      (
        await requestAs(fixture.harness.app, other, `/api/memories/${otherMemory.id}/forget`, {
          method: "POST",
        })
      ).status,
    ).toBe(200);

    const response = await requestAs(fixture.harness.app, owner, "/api/audit-events?limit=10");
    expect(response.status).toBe(200);
    const body = auditListResponseSchema.parse(await response.json());
    expect(
      body.events.map((event) => event.action).filter((action) => action !== "auth.signin"),
    ).toEqual([
      "credential.added",
      "memory.forgotten",
      "memory.deleted",
      "memory.edited",
      "test.malformed",
    ]);
    expect(body.events.some((event) => event.targetId === otherMemory.id)).toBe(false);
    expect(body.events.find((event) => event.action === "credential.added")?.metadata).toEqual({
      provider,
    });
    expect(body.events.find((event) => event.action === "memory.forgotten")?.metadata).toEqual({});
    expect(body.events.find((event) => event.action === "test.malformed")?.metadata).toEqual({});
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(memoryText);
    expect(serialized).not.toContain("red pot");
    expect(serialized).not.toContain(credentialSecret);
    for (let index = 1; index < body.events.length; index += 1) {
      const previous = body.events[index - 1];
      const current = body.events[index];
      expect(previous && current && previous.createdAt >= current.createdAt).toBe(true);
    }

    const limitedResponse = await requestAs(
      fixture.harness.app,
      owner,
      "/api/audit-events?limit=2",
    );
    expect(limitedResponse.status).toBe(200);
    const limited = auditListResponseSchema.parse(await limitedResponse.json());
    expect(limited.events).toEqual(body.events.slice(0, 2));

    const otherResponse = await requestAs(fixture.harness.app, other, "/api/audit-events?limit=10");
    expect(otherResponse.status).toBe(200);
    const otherBody = auditListResponseSchema.parse(await otherResponse.json());
    expect(otherBody.events.some((event) => event.targetId === memory.id)).toBe(false);
    expect(otherBody.events.some((event) => event.targetId === otherMemory.id)).toBe(true);
  });

  it("requires a session and validates the limit query", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner } = fixture;

    const missingSessionResponse = await fixture.harness.app.request("/api/audit-events");
    expect(missingSessionResponse.status).toBe(401);

    expect((await requestAs(fixture.harness.app, owner, "/api/audit-events?limit=0")).status).toBe(
      400,
    );
    expect(
      (await requestAs(fixture.harness.app, owner, "/api/audit-events?limit=101")).status,
    ).toBe(400);
    expect(
      (await requestAs(fixture.harness.app, owner, "/api/audit-events?limit=abc")).status,
    ).toBe(400);
  });

  it("prunes to the newest 1000 events for the account on read", async () => {
    const fixture = await createTwoAccountFixture();
    const { owner, other } = fixture;
    const base = new Date("2026-12-19T00:00:00.000Z").getTime();
    const otherId = randomUUID();
    const ownerOldestId = randomUUID();
    fixture.harness.db.db
      .insert(auditEvents)
      .values({
        id: otherId,
        userId: other.id,
        action: "test.other",
        targetType: null,
        targetId: null,
        metadataJson: "{}",
        createdAt: new Date(base),
      })
      .run();
    for (let index = 0; index < 1005; index++) {
      fixture.harness.db.db
        .insert(auditEvents)
        .values({
          id: index === 0 ? ownerOldestId : randomUUID(),
          userId: owner.id,
          action: "test.bulk",
          targetType: null,
          targetId: null,
          metadataJson: "{}",
          createdAt: new Date(base + index * 1000),
        })
        .run();
    }

    const response = await requestAs(fixture.harness.app, owner, "/api/audit-events?limit=1");
    expect(response.status).toBe(200);

    const ownerRows = fixture.harness.db.db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(eq(auditEvents.userId, owner.id))
      .all();
    expect(ownerRows).toHaveLength(1000);
    expect(ownerRows.some((row) => row.id === ownerOldestId)).toBe(false);
    const otherRows = fixture.harness.db.db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(eq(auditEvents.userId, other.id))
      .all();
    expect(otherRows.some((row) => row.id === otherId)).toBe(true);
  });
});
