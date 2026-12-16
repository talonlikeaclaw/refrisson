import { stat } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import {
  authRequest,
  cleanupHarnesses,
  createTwoAccountFixture,
  expectCrossAccountForbidden,
  type TwoAccountFixture,
} from "./test/support.js";

afterEach(cleanupHarnesses);

function createResourceApp(fixture: TwoAccountFixture, checkOwner: boolean): Hono {
  const app = new Hono();
  app.get("/api/test/resources/:id", async (c) => {
    const session = await fixture.harness.auth.api.getSession({
      headers: c.req.raw.headers,
    });
    if (!session) return c.json({ error: "Unauthorized" }, 401);
    if (c.req.param("id") !== "resource-owner") {
      return c.json({ error: "Not found" }, 404);
    }
    if (checkOwner && session.user.id !== fixture.owner.id) {
      return c.json({ error: "Forbidden" }, 403);
    }
    return c.json({ id: "resource-owner", ownerId: fixture.owner.id, viewerId: session.user.id });
  });
  return app;
}

describe("cross-account authorization", () => {
  it("creates two accounts with distinct sessions and vaults", async () => {
    const fixture = await createTwoAccountFixture();
    expect(fixture.owner.id).not.toBe(fixture.other.id);
    expect(fixture.owner.email).toBe("owner@example.test");
    expect(fixture.other.email).toBe("other@example.test");

    for (const account of [fixture.owner, fixture.other]) {
      expect((await stat(path.join(fixture.harness.vaultRoot, account.id))).isDirectory()).toBe(
        true,
      );
      const response = await authRequest(fixture.harness.app, "/get-session", {
        cookie: account.cookie,
      });
      const body = (await response.json()) as { user: { id: string; email: string } };
      expect(body.user).toMatchObject({ id: account.id, email: account.email });
    }
  });

  it("accepts the owner request and returns 403 for another account", async () => {
    const fixture = await createTwoAccountFixture();
    const app = createResourceApp(fixture, true);

    const { ownerResponse, otherResponse } = await expectCrossAccountForbidden({
      app,
      owner: fixture.owner,
      other: fixture.other,
      pathname: "/api/test/resources/resource-owner",
    });

    expect(await ownerResponse.json()).toEqual({
      id: "resource-owner",
      ownerId: fixture.owner.id,
      viewerId: fixture.owner.id,
    });
    expect(await otherResponse.json()).toEqual({ error: "Forbidden" });
  });

  it("fails when a route returns another account's resource", async () => {
    const fixture = await createTwoAccountFixture();
    const app = createResourceApp(fixture, false);

    await expect(
      expectCrossAccountForbidden({
        app,
        owner: fixture.owner,
        other: fixture.other,
        pathname: "/api/test/resources/resource-owner",
      }),
    ).rejects.toThrow(
      "Expected cross-account request to /api/test/resources/resource-owner to return HTTP 403, got HTTP 200",
    );
  });
});
