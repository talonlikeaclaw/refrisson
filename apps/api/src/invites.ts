import { createHash, randomUUID } from "node:crypto";
import { signJWT, verifyJWT } from "better-auth/crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { AppDatabase } from "./db/index.js";
import { invites } from "./db/schema.js";

export const DEFAULT_INVITE_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface CreateInviteOptions {
  email: string;
  name?: string;
  createdByUserId?: string;
  expiresInSeconds?: number;
  setup?: boolean;
  now?: Date;
}

export interface CreatedInvite {
  id: string;
  token: string;
  expiresAt: Date;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createInvite(
  db: AppDatabase,
  secret: string,
  options: CreateInviteOptions,
): Promise<CreatedInvite> {
  const email = normalizeEmail(options.email);
  if (!email.includes("@")) {
    throw new Error("Invite email is invalid");
  }
  const expiresInSeconds = options.expiresInSeconds ?? DEFAULT_INVITE_TTL_SECONDS;
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds <= 0) {
    throw new Error("Invite expiry must be a positive number of seconds");
  }

  const now = options.now ?? new Date();
  const expiresAt = new Date(now.getTime() + expiresInSeconds * 1000);
  const inviteId = randomUUID();
  const token = await signJWT(
    { type: "invite", inviteId, ...(options.setup ? { setup: true } : {}) },
    secret,
    expiresInSeconds,
  );

  await db.insert(invites).values({
    id: inviteId,
    tokenHash: hashToken(token),
    email,
    name: options.name?.trim() || null,
    createdByUserId: options.createdByUserId ?? null,
    expiresAt,
    createdAt: now,
  });

  return { id: inviteId, token, expiresAt };
}

export interface ValidInvite {
  id: string;
  email: string;
  name: string | null;
  setup?: boolean;
}

export async function resolveInvite(
  db: AppDatabase,
  secret: string,
  token: string | null | undefined,
  now: Date = new Date(),
): Promise<ValidInvite | null> {
  if (!token) return null;

  const payload = await verifyJWT(token, secret);
  if (payload?.type !== "invite" || typeof payload.inviteId !== "string") {
    return null;
  }

  const rows = await db.select().from(invites).where(eq(invites.id, payload.inviteId)).limit(1);
  const invite = rows[0];
  if (!invite) return null;
  if (invite.tokenHash !== hashToken(token)) return null;
  if (invite.usedAt) return null;
  if (invite.expiresAt.getTime() <= now.getTime()) return null;
  if (!invite.email) return null;

  return {
    id: invite.id,
    email: invite.email,
    name: invite.name,
    ...(payload.setup === true ? { setup: true } : {}),
  };
}

export async function consumeInvite(
  db: AppDatabase,
  inviteId: string,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const rows = await db
    .update(invites)
    .set({ usedAt: now, usedByUserId: userId })
    .where(and(eq(invites.id, inviteId), isNull(invites.usedAt)))
    .returning({ id: invites.id });
  return rows.length === 1;
}
