import { randomUUID } from "node:crypto";
import {
  providerCredentialDeleteResponseSchema,
  providerCredentialInputSchema,
  providerCredentialListResponseSchema,
  providerCredentialMetadataSchema,
  providerCredentialTestResponseSchema,
} from "@refrisson/shared";
import { and, asc, eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppAuth } from "./auth.js";
import type { CredentialConfig } from "./config.js";
import {
  credentialAad,
  decryptCredentialWithConfig,
  encryptCredential,
} from "./credential-crypto.js";
import type { AppDatabase } from "./db/index.js";
import { auditEvents, providerKeys } from "./db/schema.js";
import { createProviderTester, ProviderTestError, type ProviderTester } from "./provider-test.js";

const credentialIdSchema = z.uuid();

const credentialMetadataColumns = {
  id: providerKeys.id,
  provider: providerKeys.provider,
  lastFour: providerKeys.lastFour,
  algorithm: providerKeys.algorithm,
  keyVersion: providerKeys.keyVersion,
  createdAt: providerKeys.createdAt,
  lastUsedAt: providerKeys.lastUsedAt,
} as const;

type CredentialMetadataRow = {
  id: string;
  provider: string;
  lastFour: string;
  algorithm: string;
  keyVersion: number;
  createdAt: Date;
  lastUsedAt: Date | null;
};

export interface CredentialRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  config: CredentialConfig;
  trustedOrigins: string[];
  tester?: ProviderTester;
  now?: () => Date;
}

function metadataFromRow(row: CredentialMetadataRow) {
  return providerCredentialMetadataSchema.parse({
    id: row.id,
    provider: row.provider,
    lastFour: row.lastFour,
    algorithm: row.algorithm,
    keyVersion: row.keyVersion,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  });
}

export interface CredentialRotationOptions {
  db: AppDatabase;
  config: CredentialConfig;
  now?: () => Date;
}

export interface CredentialRotationResult {
  rotated: number;
  unchanged: number;
}

export function rotateProviderCredentials(
  options: CredentialRotationOptions,
): CredentialRotationResult {
  const now = options.now ?? (() => new Date());
  return options.db.transaction((tx) => {
    const rows = tx.select().from(providerKeys).orderBy(asc(providerKeys.id)).all();
    const rotatedAt = now();
    let rotated = 0;
    let unchanged = 0;
    for (const row of rows) {
      if (row.keyVersion === options.config.keyVersion) {
        unchanged++;
        continue;
      }
      const aad = credentialAad(row.userId, row.provider);
      const apiKey = decryptCredentialWithConfig(row, options.config, aad);
      const encrypted = encryptCredential(
        apiKey,
        { key: options.config.masterKey, keyVersion: options.config.keyVersion },
        aad,
      );
      tx.update(providerKeys)
        .set({
          ciphertext: encrypted.ciphertext,
          nonce: encrypted.nonce,
          algorithm: encrypted.algorithm,
          keyVersion: encrypted.keyVersion,
        })
        .where(eq(providerKeys.id, row.id))
        .run();
      tx.insert(auditEvents)
        .values({
          id: randomUUID(),
          userId: row.userId,
          action: "credential.rotated",
          targetType: "provider_credential",
          targetId: row.id,
          metadataJson: JSON.stringify({ provider: row.provider }),
          createdAt: rotatedAt,
        })
        .run();
      rotated++;
    }
    return { rotated, unchanged };
  });
}

function hasTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

export function registerCredentialRoutes(app: Hono, options: CredentialRoutesOptions): void {
  const now = options.now ?? (() => new Date());
  const tester = options.tester ?? createProviderTester(options.config.providerBaseUrls);

  async function requireUserId(c: Context): Promise<string | null> {
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    return session?.user.id ?? null;
  }

  function rejectUntrustedOrigin(c: Context): Response | null {
    if (!hasTrustedOrigin(c.req.header("origin"), options.trustedOrigins)) {
      return c.json({ error: "Invalid origin" }, 403);
    }
    return null;
  }

  async function writeAuditEvent(
    userId: string,
    action: string,
    credentialId: string,
    provider: string,
  ): Promise<void> {
    await options.db.insert(auditEvents).values({
      id: randomUUID(),
      userId,
      action,
      targetType: "provider_credential",
      targetId: credentialId,
      metadataJson: JSON.stringify({ provider }),
      createdAt: now(),
    });
  }

  app.get("/api/providers/credentials", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const rows = await options.db
      .select(credentialMetadataColumns)
      .from(providerKeys)
      .where(eq(providerKeys.userId, userId))
      .orderBy(asc(providerKeys.provider));

    return c.json(
      providerCredentialListResponseSchema.parse({ credentials: rows.map(metadataFromRow) }),
      200,
    );
  });

  app.post("/api/providers/credentials", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = providerCredentialInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid request",
          issues: parsed.error.issues.map((issue) => issue.message),
        },
        400,
      );
    }

    const { provider, apiKey } = parsed.data;
    const encrypted = encryptCredential(
      apiKey,
      { key: options.config.masterKey, keyVersion: options.config.keyVersion },
      credentialAad(userId, provider),
    );
    const lastFour = apiKey.slice(-4);
    const existing = await options.db
      .select({ id: providerKeys.id })
      .from(providerKeys)
      .where(and(eq(providerKeys.userId, userId), eq(providerKeys.provider, provider)))
      .limit(1);

    if (existing[0]) {
      const [updated] = await options.db
        .update(providerKeys)
        .set({
          ciphertext: encrypted.ciphertext,
          nonce: encrypted.nonce,
          algorithm: encrypted.algorithm,
          keyVersion: encrypted.keyVersion,
          lastFour,
          lastUsedAt: null,
        })
        .where(and(eq(providerKeys.id, existing[0].id), eq(providerKeys.userId, userId)))
        .returning(credentialMetadataColumns);
      if (!updated) throw new Error("Credential update failed");
      await writeAuditEvent(userId, "credential.replaced", updated.id, provider);
      return c.json(metadataFromRow(updated), 200);
    }

    const [inserted] = await options.db
      .insert(providerKeys)
      .values({
        id: randomUUID(),
        userId,
        provider,
        ciphertext: encrypted.ciphertext,
        nonce: encrypted.nonce,
        algorithm: encrypted.algorithm,
        keyVersion: encrypted.keyVersion,
        lastFour,
        createdAt: now(),
        lastUsedAt: null,
      })
      .returning(credentialMetadataColumns);
    if (!inserted) throw new Error("Credential insert failed");
    await writeAuditEvent(userId, "credential.added", inserted.id, provider);
    return c.json(metadataFromRow(inserted), 201);
  });

  app.post("/api/providers/credentials/:id/test", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const parsedId = credentialIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Credential not found" }, 404);

    const rows = await options.db
      .select()
      .from(providerKeys)
      .where(eq(providerKeys.id, parsedId.data))
      .limit(1);
    const row = rows[0];
    if (!row) return c.json({ error: "Credential not found" }, 404);
    if (row.userId !== userId) return c.json({ error: "Forbidden" }, 403);

    let apiKey: string;
    try {
      apiKey = decryptCredentialWithConfig(
        row,
        options.config,
        credentialAad(row.userId, row.provider),
      );
    } catch {
      return c.json({ error: "Credential cannot be read" }, 500);
    }

    try {
      await tester({ provider: row.provider, apiKey, signal: c.req.raw.signal });
    } catch (error) {
      if (error instanceof ProviderTestError) {
        if (error.code === "PROVIDER_NOT_CONFIGURED") {
          return c.json({ error: "Provider test is not configured" }, 503);
        }
        if (error.code === "INVALID_CREDENTIAL") {
          return c.json({ error: "The provider rejected the credential" }, 400);
        }
        return c.json({ error: error.message }, 502);
      }
      return c.json({ error: "Provider test failed" }, 502);
    }

    options.db
      .update(providerKeys)
      .set({ lastUsedAt: now() })
      .where(and(eq(providerKeys.id, row.id), eq(providerKeys.userId, userId)))
      .run();
    return c.json(
      providerCredentialTestResponseSchema.parse({
        ok: true,
        provider: row.provider,
        lastFour: row.lastFour,
        testedAt: now().toISOString(),
      }),
      200,
    );
  });

  app.delete("/api/providers/credentials/:id", async (c) => {
    const originError = rejectUntrustedOrigin(c);
    if (originError) return originError;
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);

    const parsedId = credentialIdSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "Credential not found" }, 404);

    const rows = await options.db
      .select({ id: providerKeys.id, userId: providerKeys.userId, provider: providerKeys.provider })
      .from(providerKeys)
      .where(eq(providerKeys.id, parsedId.data))
      .limit(1);
    const row = rows[0];
    if (!row) return c.json({ error: "Credential not found" }, 404);
    if (row.userId !== userId) return c.json({ error: "Forbidden" }, 403);

    await options.db
      .delete(providerKeys)
      .where(and(eq(providerKeys.id, row.id), eq(providerKeys.userId, userId)));
    await writeAuditEvent(userId, "credential.deleted", row.id, row.provider);
    return c.json(providerCredentialDeleteResponseSchema.parse({ ok: true }), 200);
  });
}
