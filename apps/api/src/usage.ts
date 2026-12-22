import { randomUUID } from "node:crypto";
import { type UsageSummary, usageSummaryResponseSchema } from "@refrisson/shared";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { AppAuth } from "./auth.js";
import type { UsageConfig } from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { usageEvents } from "./db/schema.js";

const NO_USAGE_CAP: UsageConfig = { monthlyCapTokens: null, providerMonthlyCapTokens: {} };

export interface UsageRecordInput {
  id?: string;
  userId: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  costUsd: number;
  createdAt: Date;
}

export interface UsageRoutesOptions {
  auth: AppAuth;
  db: AppDatabase;
  config?: UsageConfig;
  now?: () => Date;
}

function tokenCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function costValue(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

export function usageMonthRange(now: Date): { month: string; start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { month: start.toISOString().slice(0, 7), start, end };
}

export function recordUsage(db: AppDatabase, input: UsageRecordInput): void {
  db.insert(usageEvents)
    .values({
      id: input.id ?? randomUUID(),
      userId: input.userId,
      provider: input.provider,
      model: input.model,
      inputTokens: tokenCount(input.inputTokens),
      outputTokens: tokenCount(input.outputTokens),
      cacheReadTokens: tokenCount(input.cacheReadTokens),
      cacheWriteTokens: tokenCount(input.cacheWriteTokens),
      totalTokens: tokenCount(input.totalTokens),
      costUsd: costValue(input.costUsd),
      createdAt: input.createdAt,
    })
    .run();
}

export function getMonthlyTokenTotal(
  db: AppDatabase,
  userId: string,
  now: Date,
  provider?: string,
): number {
  const { start, end } = usageMonthRange(now);
  const filters = [
    eq(usageEvents.userId, userId),
    gte(usageEvents.createdAt, start),
    lt(usageEvents.createdAt, end),
  ];
  if (provider !== undefined) filters.push(eq(usageEvents.provider, provider));
  const row = db
    .select({
      total: sql<number>`coalesce(sum(${usageEvents.totalTokens}), 0)`,
    })
    .from(usageEvents)
    .where(and(...filters))
    .get();
  return tokenCount(row?.total);
}

export function getMonthlyUsage(
  db: AppDatabase,
  userId: string,
  now: Date,
  config: UsageConfig = NO_USAGE_CAP,
): UsageSummary {
  const { month, start, end } = usageMonthRange(now);
  const row = db
    .select({
      calls: sql<number>`count(*)`,
      inputTokens: sql<number>`coalesce(sum(${usageEvents.inputTokens}), 0)`,
      outputTokens: sql<number>`coalesce(sum(${usageEvents.outputTokens}), 0)`,
      cacheReadTokens: sql<number>`coalesce(sum(${usageEvents.cacheReadTokens}), 0)`,
      cacheWriteTokens: sql<number>`coalesce(sum(${usageEvents.cacheWriteTokens}), 0)`,
      totalTokens: sql<number>`coalesce(sum(${usageEvents.totalTokens}), 0)`,
      costUsd: sql<number>`coalesce(sum(${usageEvents.costUsd}), 0)`,
    })
    .from(usageEvents)
    .where(
      and(
        eq(usageEvents.userId, userId),
        gte(usageEvents.createdAt, start),
        lt(usageEvents.createdAt, end),
      ),
    )
    .get();

  const providerRows = db
    .select({
      provider: usageEvents.provider,
      calls: sql<number>`count(*)`,
      inputTokens: sql<number>`coalesce(sum(${usageEvents.inputTokens}), 0)`,
      outputTokens: sql<number>`coalesce(sum(${usageEvents.outputTokens}), 0)`,
      cacheReadTokens: sql<number>`coalesce(sum(${usageEvents.cacheReadTokens}), 0)`,
      cacheWriteTokens: sql<number>`coalesce(sum(${usageEvents.cacheWriteTokens}), 0)`,
      totalTokens: sql<number>`coalesce(sum(${usageEvents.totalTokens}), 0)`,
      costUsd: sql<number>`coalesce(sum(${usageEvents.costUsd}), 0)`,
    })
    .from(usageEvents)
    .where(
      and(
        eq(usageEvents.userId, userId),
        gte(usageEvents.createdAt, start),
        lt(usageEvents.createdAt, end),
      ),
    )
    .groupBy(usageEvents.provider)
    .all();

  const providerRowMap = new Map(providerRows.map((row) => [row.provider, row]));
  const providerNames = new Set([
    ...providerRows.map((row) => row.provider),
    ...Object.keys(config.providerMonthlyCapTokens),
  ]);
  const providers = [...providerNames].sort().map((providerName) => {
    const providerRow = providerRowMap.get(providerName);
    const providerTotalTokens = tokenCount(providerRow?.totalTokens);
    const providerCap = config.providerMonthlyCapTokens[providerName] ?? null;
    return {
      provider: providerName,
      calls: tokenCount(providerRow?.calls),
      inputTokens: tokenCount(providerRow?.inputTokens),
      outputTokens: tokenCount(providerRow?.outputTokens),
      cacheReadTokens: tokenCount(providerRow?.cacheReadTokens),
      cacheWriteTokens: tokenCount(providerRow?.cacheWriteTokens),
      totalTokens: providerTotalTokens,
      costUsd: costValue(providerRow?.costUsd),
      monthlyCapTokens: providerCap,
      remainingTokens: providerCap === null ? null : Math.max(0, providerCap - providerTotalTokens),
      capReached: providerCap !== null && providerTotalTokens >= providerCap,
    };
  });

  const totalTokens = tokenCount(row?.totalTokens);
  const monthlyCapTokens = config.monthlyCapTokens;
  const capReached = monthlyCapTokens !== null && totalTokens >= monthlyCapTokens;
  return {
    month,
    calls: tokenCount(row?.calls),
    inputTokens: tokenCount(row?.inputTokens),
    outputTokens: tokenCount(row?.outputTokens),
    cacheReadTokens: tokenCount(row?.cacheReadTokens),
    cacheWriteTokens: tokenCount(row?.cacheWriteTokens),
    totalTokens,
    costUsd: costValue(row?.costUsd),
    monthlyCapTokens,
    remainingTokens: monthlyCapTokens === null ? null : Math.max(0, monthlyCapTokens - totalTokens),
    capReached,
    providers,
  };
}

export function registerUsageRoutes(app: Hono, options: UsageRoutesOptions): void {
  const now = options.now ?? (() => new Date());
  const config = options.config ?? NO_USAGE_CAP;

  async function requireUserId(c: Context): Promise<string | null> {
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    return session?.user.id ?? null;
  }

  app.get("/api/usage", async (c) => {
    const userId = await requireUserId(c);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    return c.json(
      usageSummaryResponseSchema.parse({
        usage: getMonthlyUsage(options.db, userId, now(), config),
      }),
      200,
    );
  });
}
