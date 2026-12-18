import {
  inviteCreatedResponseSchema,
  inviteListResponseSchema,
  setupStatusResponseSchema,
} from "@refrisson/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { invites, users } from "./db/schema.js";
import {
  apiRequest,
  authRequest,
  cleanupHarnesses,
  createHarness,
  createTwoAccountFixture,
  createVirtualAuthenticator,
  type Harness,
  mergeCookies,
  type PasskeyRegistrationOptions,
  registrationResponse,
} from "./test/support.js";

afterEach(cleanupHarnesses);

async function registerWithInvite(center: Harness, token: string): Promise<Response> {
  const authenticator = createVirtualAuthenticator();
  const optionsResponse = await authRequest(
    center.app,
    `/passkey/generate-register-options?context=${encodeURIComponent(token)}`,
  );
  if (optionsResponse.status !== 200) return optionsResponse;
  const options = (await optionsResponse.json()) as PasskeyRegistrationOptions;
  return authRequest(center.app, "/passkey/verify-registration", {
    method: "POST",
    cookie: mergeCookies(undefined, optionsResponse),
    body: {
      response: registrationResponse(authenticator, options),
      name: "Laptop passkey",
    },
  });
}

describe("first-account setup", () => {
  it("reports setup required, creates a setup invite, and registers the first account", async () => {
    const center = await createHarness();

    const statusResponse = await apiRequest(center.app, "/api/setup/status");
    expect(statusResponse.status).toBe(200);
    expect(setupStatusResponseSchema.parse(await statusResponse.json())).toEqual({
      setupRequired: true,
    });

    const untrusted = await apiRequest(center.app, "/api/setup/invite", {
      method: "POST",
      origin: "https://evil.example.test",
      body: { email: "admin@example.test", name: "Admin" },
    });
    expect(untrusted.status).toBe(403);

    const invalid = await apiRequest(center.app, "/api/setup/invite", {
      method: "POST",
      body: { email: "not-an-email", name: "Admin" },
    });
    expect(invalid.status).toBe(400);

    const firstResponse = await apiRequest(center.app, "/api/setup/invite", {
      method: "POST",
      body: { email: "Admin@Example.test", name: "Admin" },
    });
    expect(firstResponse.status).toBe(201);
    const first = inviteCreatedResponseSchema.parse(await firstResponse.json());
    expect(first.invite).toMatchObject({
      email: "admin@example.test",
      name: "Admin",
      usedAt: null,
    });
    expect(first.url).toContain(`/onboarding?invite=${encodeURIComponent(first.token)}`);

    const secondResponse = await apiRequest(center.app, "/api/setup/invite", {
      method: "POST",
      body: { email: "other-admin@example.test", name: "Other" },
    });
    expect(secondResponse.status).toBe(201);
    const second = inviteCreatedResponseSchema.parse(await secondResponse.json());

    const rows = await center.db.db.select().from(invites).where(eq(invites.id, first.invite.id));
    expect(rows[0]?.tokenHash).not.toBe(first.token);

    const registerResponse = await registerWithInvite(center, first.token);
    expect(registerResponse.status).toBe(200);
    const body = (await registerResponse.json()) as { user: { id: string; email: string } };
    expect(body.user.email).toBe("admin@example.test");
    expect(await center.db.db.select().from(users)).toHaveLength(1);

    const usedRows = await center.db.db
      .select()
      .from(invites)
      .where(eq(invites.id, first.invite.id));
    expect(usedRows[0]?.usedAt).toBeInstanceOf(Date);
    expect(usedRows[0]?.usedByUserId).toBe(body.user.id);

    const afterStatus = await apiRequest(center.app, "/api/setup/status");
    expect(setupStatusResponseSchema.parse(await afterStatus.json())).toEqual({
      setupRequired: false,
    });

    const closed = await apiRequest(center.app, "/api/setup/invite", {
      method: "POST",
      body: { email: "third-admin@example.test", name: "Third" },
    });
    expect(closed.status).toBe(409);
    expect(await closed.json()).toMatchObject({ code: "SETUP_COMPLETE" });

    const staleInviteResponse = await registerWithInvite(center, second.token);
    expect(staleInviteResponse.status).toBe(400);
    expect(await center.db.db.select().from(users)).toHaveLength(1);
  });

  it("allows only one first account when setup registrations race", async () => {
    const center = await createHarness();
    const inviteResponses = await Promise.all(
      ["first@example.test", "second@example.test"].map((email) =>
        apiRequest(center.app, "/api/setup/invite", {
          method: "POST",
          body: { email, name: "Admin" },
        }),
      ),
    );
    const invitesCreated = await Promise.all(
      inviteResponses.map(async (response) => {
        expect(response.status).toBe(201);
        return inviteCreatedResponseSchema.parse(await response.json());
      }),
    );
    const registrations = await Promise.all(
      invitesCreated.map(async (created) => {
        const authenticator = createVirtualAuthenticator();
        const optionsResponse = await authRequest(
          center.app,
          `/passkey/generate-register-options?context=${encodeURIComponent(created.token)}`,
        );
        expect(optionsResponse.status).toBe(200);
        const options = (await optionsResponse.json()) as PasskeyRegistrationOptions;
        return {
          authenticator,
          options,
          cookie: mergeCookies(undefined, optionsResponse),
        };
      }),
    );
    const verifyResponses = await Promise.all(
      registrations.map((registration) =>
        authRequest(center.app, "/passkey/verify-registration", {
          method: "POST",
          cookie: registration.cookie,
          body: {
            response: registrationResponse(registration.authenticator, registration.options),
            name: "Racing passkey",
          },
        }),
      ),
    );
    expect(verifyResponses.map((response) => response.status).sort()).toEqual([200, 400]);
    expect(await center.db.db.select().from(users)).toHaveLength(1);
  });

  it("throttles setup invite creation", async () => {
    const center = await createHarness();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await apiRequest(center.app, "/api/setup/invite", {
        method: "POST",
        body: { email: `admin${attempt}@example.test`, name: "Admin" },
      });
      expect(response.status).toBe(201);
    }
    const limited = await apiRequest(center.app, "/api/setup/invite", {
      method: "POST",
      body: { email: "admin-last@example.test", name: "Admin" },
    });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ code: "SETUP_RATE_LIMITED" });
  });
});

describe("account invites", () => {
  it("requires a session and trusted origin, lists only the current account's invites, and registers from the URL token", async () => {
    const fixture = await createTwoAccountFixture();

    const unauthorized = await apiRequest(fixture.harness.app, "/api/invites", {
      method: "POST",
      body: { email: "friend@example.test" },
    });
    expect(unauthorized.status).toBe(401);

    const untrusted = await apiRequest(fixture.harness.app, "/api/invites", {
      account: fixture.owner,
      method: "POST",
      origin: "https://evil.example.test",
      body: { email: "friend@example.test" },
    });
    expect(untrusted.status).toBe(403);

    const invalid = await apiRequest(fixture.harness.app, "/api/invites", {
      account: fixture.owner,
      method: "POST",
      body: { email: "bad", expiresInDays: 99 },
    });
    expect(invalid.status).toBe(400);

    const createdResponse = await apiRequest(fixture.harness.app, "/api/invites", {
      account: fixture.owner,
      method: "POST",
      body: { email: "Friend@Example.test", name: "Friend" },
    });
    expect(createdResponse.status).toBe(201);
    const created = inviteCreatedResponseSchema.parse(await createdResponse.json());
    expect(created.invite).toMatchObject({
      email: "friend@example.test",
      name: "Friend",
      usedAt: null,
    });
    expect(created.url).toContain(`/onboarding?invite=${encodeURIComponent(created.token)}`);

    const stored = await fixture.harness.db.db
      .select()
      .from(invites)
      .where(eq(invites.id, created.invite.id));
    expect(stored[0]?.createdByUserId).toBe(fixture.owner.id);
    expect(stored[0]?.tokenHash).not.toBe(created.token);

    const ownerListResponse = await apiRequest(fixture.harness.app, "/api/invites", {
      account: fixture.owner,
    });
    expect(ownerListResponse.status).toBe(200);
    const ownerText = await ownerListResponse.text();
    expect(ownerText).not.toContain(created.token);
    expect(ownerText).not.toContain(stored[0]?.tokenHash ?? "unreachable");
    const ownerList = inviteListResponseSchema.parse(JSON.parse(ownerText));
    expect(ownerList.invites).toHaveLength(1);
    expect(ownerList.invites[0]).toMatchObject({
      id: created.invite.id,
      email: "friend@example.test",
      name: "Friend",
      usedAt: null,
    });

    const otherListResponse = await apiRequest(fixture.harness.app, "/api/invites", {
      account: fixture.other,
    });
    expect(otherListResponse.status).toBe(200);
    expect(inviteListResponseSchema.parse(await otherListResponse.json()).invites).toEqual([]);

    const registerResponse = await registerWithInvite(fixture.harness, created.token);
    expect(registerResponse.status).toBe(200);
    const registerBody = (await registerResponse.json()) as { user: { email: string } };
    expect(registerBody.user.email).toBe("friend@example.test");

    const listAfterUse = inviteListResponseSchema.parse(
      await (
        await apiRequest(fixture.harness.app, "/api/invites", { account: fixture.owner })
      ).json(),
    );
    expect(listAfterUse.invites[0]?.usedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
