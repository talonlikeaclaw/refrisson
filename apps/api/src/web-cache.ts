import { createHash } from "node:crypto";
import { and, asc, count, eq, inArray, lt } from "drizzle-orm";
import type { AppDatabase } from "./db/index.js";
import { messageSources, messages, webPageCache, webPageUrls } from "./db/schema.js";

export const WEB_CACHE_MAX_PAGES = 12;
export const WEB_CACHE_MAX_URL_ALIASES = 24;
export const WEB_CACHE_URL_TTL_MS = 24 * 60 * 60 * 1000;

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function hashWithPrefix(text: string): string {
  return `sha256:${sha256Text(text)}`;
}

export interface CachedWebPage {
  requestedUrl: string;
  finalUrl: string;
  title: string;
  contentHash: string;
  markdown: string;
}

export function readCachedWebPage(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  requestedUrl: string,
  now: Date,
): CachedWebPage | null {
  const mapping = db
    .select()
    .from(webPageUrls)
    .where(
      and(
        eq(webPageUrls.userId, userId),
        eq(webPageUrls.conversationId, conversationId),
        eq(webPageUrls.requestedUrl, requestedUrl),
      ),
    )
    .get();
  if (!mapping) return null;
  if (now.getTime() - mapping.fetchedAt.getTime() > WEB_CACHE_URL_TTL_MS) {
    db.delete(webPageUrls)
      .where(
        and(
          eq(webPageUrls.userId, userId),
          eq(webPageUrls.conversationId, conversationId),
          eq(webPageUrls.requestedUrl, requestedUrl),
        ),
      )
      .run();
    return null;
  }
  const content = db
    .select()
    .from(webPageCache)
    .where(
      and(
        eq(webPageCache.userId, userId),
        eq(webPageCache.conversationId, conversationId),
        eq(webPageCache.contentHash, mapping.contentHash),
      ),
    )
    .get();
  if (!content) {
    db.delete(webPageUrls)
      .where(
        and(
          eq(webPageUrls.userId, userId),
          eq(webPageUrls.conversationId, conversationId),
          eq(webPageUrls.requestedUrl, requestedUrl),
        ),
      )
      .run();
    return null;
  }
  db.update(webPageCache)
    .set({ lastAccessedAt: now })
    .where(
      and(
        eq(webPageCache.userId, userId),
        eq(webPageCache.conversationId, conversationId),
        eq(webPageCache.contentHash, mapping.contentHash),
      ),
    )
    .run();
  return {
    requestedUrl,
    finalUrl: mapping.finalUrl,
    title: mapping.title,
    contentHash: mapping.contentHash,
    markdown: content.markdown,
  };
}

export function writeCachedWebPage(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  page: {
    requestedUrl: string;
    finalUrl: string;
    title: string;
    contentHash: string;
    markdown: string;
  },
  now: Date,
): void {
  db.transaction((tx) => {
    tx.insert(webPageCache)
      .values({
        userId,
        conversationId,
        contentHash: page.contentHash,
        markdown: page.markdown,
        lastAccessedAt: now,
      })
      .onConflictDoUpdate({
        target: [webPageCache.userId, webPageCache.conversationId, webPageCache.contentHash],
        set: { markdown: page.markdown, lastAccessedAt: now },
      })
      .run();
    tx.insert(webPageUrls)
      .values({
        userId,
        conversationId,
        requestedUrl: page.requestedUrl,
        finalUrl: page.finalUrl,
        title: page.title,
        contentHash: page.contentHash,
        fetchedAt: now,
      })
      .onConflictDoUpdate({
        target: [webPageUrls.userId, webPageUrls.conversationId, webPageUrls.requestedUrl],
        set: {
          finalUrl: page.finalUrl,
          title: page.title,
          contentHash: page.contentHash,
          fetchedAt: now,
        },
      })
      .run();
    // Expire old URL aliases.
    tx.delete(webPageUrls)
      .where(
        and(
          eq(webPageUrls.userId, userId),
          eq(webPageUrls.conversationId, conversationId),
          lt(webPageUrls.fetchedAt, new Date(now.getTime() - WEB_CACHE_URL_TTL_MS)),
        ),
      )
      .run();
    // Evict least recently accessed page contents beyond the cap.
    const cacheRows = tx
      .select({
        contentHash: webPageCache.contentHash,
        lastAccessedAt: webPageCache.lastAccessedAt,
      })
      .from(webPageCache)
      .where(and(eq(webPageCache.userId, userId), eq(webPageCache.conversationId, conversationId)))
      .orderBy(asc(webPageCache.lastAccessedAt), asc(webPageCache.contentHash))
      .all();
    if (cacheRows.length > WEB_CACHE_MAX_PAGES) {
      const evicted = cacheRows.slice(0, cacheRows.length - WEB_CACHE_MAX_PAGES);
      const evictedHashes = evicted.map((row) => row.contentHash);
      for (const contentHash of evictedHashes) {
        tx.delete(webPageCache)
          .where(
            and(
              eq(webPageCache.userId, userId),
              eq(webPageCache.conversationId, conversationId),
              eq(webPageCache.contentHash, contentHash),
            ),
          )
          .run();
      }
      if (evictedHashes.length > 0) {
        tx.delete(webPageUrls)
          .where(
            and(
              eq(webPageUrls.userId, userId),
              eq(webPageUrls.conversationId, conversationId),
              inArray(webPageUrls.contentHash, evictedHashes),
            ),
          )
          .run();
      }
    }
    // Evict oldest URL aliases beyond the cap.
    const aliasRows = tx
      .select({ requestedUrl: webPageUrls.requestedUrl, fetchedAt: webPageUrls.fetchedAt })
      .from(webPageUrls)
      .where(and(eq(webPageUrls.userId, userId), eq(webPageUrls.conversationId, conversationId)))
      .orderBy(asc(webPageUrls.fetchedAt), asc(webPageUrls.requestedUrl))
      .all();
    if (aliasRows.length > WEB_CACHE_MAX_URL_ALIASES) {
      for (const alias of aliasRows.slice(0, aliasRows.length - WEB_CACHE_MAX_URL_ALIASES)) {
        tx.delete(webPageUrls)
          .where(
            and(
              eq(webPageUrls.userId, userId),
              eq(webPageUrls.conversationId, conversationId),
              eq(webPageUrls.requestedUrl, alias.requestedUrl),
            ),
          )
          .run();
      }
    }
  });
}

export function hasPersistedExcerptHash(
  db: AppDatabase,
  userId: string,
  conversationId: string,
  excerptHash: string,
): boolean {
  const row = db
    .select({ id: messageSources.id })
    .from(messageSources)
    .innerJoin(messages, eq(messageSources.messageId, messages.id))
    .where(
      and(
        eq(messageSources.userId, userId),
        eq(messages.userId, userId),
        eq(messages.conversationId, conversationId),
        eq(messageSources.excerptHash, excerptHash),
      ),
    )
    .limit(1)
    .get();
  return Boolean(row);
}

export function countCachedPagesForConversation(
  db: AppDatabase,
  userId: string,
  conversationId: string,
): number {
  const row = db
    .select({ value: count() })
    .from(webPageCache)
    .where(and(eq(webPageCache.userId, userId), eq(webPageCache.conversationId, conversationId)))
    .get();
  return row?.value ?? 0;
}
