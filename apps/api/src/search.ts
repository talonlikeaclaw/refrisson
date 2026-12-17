import { type WebSearchResult, webSearchResultSchema } from "@refrisson/shared";
import { z } from "zod";
import type { SearchConfig } from "./config.js";

export const SEARCH_TIMEOUT_MS = 10_000;
export const SEARCH_MAX_RESPONSE_BYTES = 1024 * 1024;
export const SEARCH_QUERY_MAX_LENGTH = 400;
export const SEARCH_DEFAULT_COUNT = 5;
export const SEARCH_MAX_COUNT = 10;

const SEARCH_USER_AGENT = "Refrisson/0.1 (self-hosted assistant; web_search)";

export type SearchErrorCode =
  | "SEARCH_INVALID_QUERY"
  | "SEARCH_NOT_CONFIGURED"
  | "SEARCH_AUTH_FAILED"
  | "SEARCH_RATE_LIMITED"
  | "SEARCH_UNAVAILABLE"
  | "SEARCH_TIMEOUT"
  | "SEARCH_ABORTED"
  | "SEARCH_INVALID_RESPONSE";

export class SearchError extends Error {
  readonly code: SearchErrorCode;

  constructor(code: SearchErrorCode, message: string) {
    super(message);
    this.name = "SearchError";
    this.code = code;
  }
}

export interface SearchOptions {
  query: string;
  count?: number;
  apiKey?: string;
  signal?: AbortSignal;
}

export interface SearchClientOptions {
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export type SearchClient = (options: SearchOptions) => Promise<WebSearchResult[]>;

interface RawSearchResult {
  title: string;
  url: string;
  snippet: string;
}

const braveResponseSchema = z.object({
  web: z
    .object({
      results: z
        .array(
          z.object({
            title: z.string(),
            url: z.string(),
            description: z.string().nullable().optional(),
          }),
        )
        .default([]),
    })
    .optional(),
});

const searxngResponseSchema = z.object({
  results: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      content: z.string().nullable().optional(),
    }),
  ),
});

function endpointUrl(baseUrl: string, path: string, params: Record<string, string>): URL {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${path}`;
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url;
}

function normalizeResults(raw: RawSearchResult[], count: number): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  for (const item of raw) {
    if (results.length >= count) break;
    const title = item.title.replace(/\s+/g, " ").trim().slice(0, 300);
    if (!title) continue;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(item.url.trim());
    } catch {
      continue;
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") continue;
    if (parsedUrl.username || parsedUrl.password) continue;
    const snippet = item.snippet.replace(/\s+/g, " ").trim().slice(0, 1000);
    const parsed = webSearchResultSchema.safeParse({
      title,
      url: parsedUrl.toString(),
      snippet,
    });
    if (parsed.success) results.push(parsed.data);
  }
  return results;
}

async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new SearchError("SEARCH_INVALID_RESPONSE", "Search provider response is too large");
    }
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new SearchError("SEARCH_INVALID_RESPONSE", "Search provider response is too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
}

function parseProviderResults(
  config: SearchConfig,
  payload: unknown,
  count: number,
): WebSearchResult[] {
  if (config.provider === "brave") {
    const parsed = braveResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new SearchError(
        "SEARCH_INVALID_RESPONSE",
        "Search provider returned an invalid response",
      );
    }
    const raw = (parsed.data.web?.results ?? []).map((result) => ({
      title: result.title,
      url: result.url,
      snippet: result.description ?? "",
    }));
    return normalizeResults(raw, count);
  }

  const parsed = searxngResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new SearchError(
      "SEARCH_INVALID_RESPONSE",
      "Search provider returned an invalid response",
    );
  }
  const raw = parsed.data.results.map((result) => ({
    title: result.title,
    url: result.url,
    snippet: result.content ?? "",
  }));
  return normalizeResults(raw, count);
}

export function createSearchClient(
  config: SearchConfig,
  options: SearchClientOptions = {},
): SearchClient {
  const timeoutMs = options.timeoutMs ?? SEARCH_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? SEARCH_MAX_RESPONSE_BYTES;

  return async ({ query, count, apiKey, signal }) => {
    const normalizedQuery = query.trim().replace(/\s+/g, " ");
    if (normalizedQuery.length === 0 || normalizedQuery.length > SEARCH_QUERY_MAX_LENGTH) {
      throw new SearchError(
        "SEARCH_INVALID_QUERY",
        `Search query must be between 1 and ${SEARCH_QUERY_MAX_LENGTH} characters`,
      );
    }
    const resultCount = Math.min(
      Math.max(Math.trunc(count ?? SEARCH_DEFAULT_COUNT), 1),
      SEARCH_MAX_COUNT,
    );
    const credential = apiKey?.trim() || undefined;
    if (config.provider === "brave" && !credential) {
      throw new SearchError("SEARCH_NOT_CONFIGURED", "Search provider credential is required");
    }

    const url =
      config.provider === "brave"
        ? endpointUrl(config.baseUrl, "/web/search", {
            q: normalizedQuery,
            count: String(resultCount),
          })
        : endpointUrl(config.baseUrl, "/search", {
            q: normalizedQuery,
            format: "json",
          });

    const headers: Record<string, string> = {
      accept: "application/json",
      "user-agent": SEARCH_USER_AGENT,
    };
    if (config.provider === "brave" && credential) {
      headers["x-subscription-token"] = credential;
    } else if (credential) {
      headers.authorization = `Bearer ${credential}`;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onCallerAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        throw new SearchError("SEARCH_ABORTED", "Search was aborted");
      }
      signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    try {
      let response: Response;
      try {
        response = await fetch(url, {
          method: "GET",
          headers,
          redirect: "error",
          signal: controller.signal,
        });
      } catch {
        if (timedOut) {
          throw new SearchError("SEARCH_TIMEOUT", "Search provider request timed out");
        }
        if (signal?.aborted) {
          throw new SearchError("SEARCH_ABORTED", "Search was aborted");
        }
        throw new SearchError("SEARCH_UNAVAILABLE", "Search provider request failed");
      }

      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => undefined);
        throw new SearchError("SEARCH_AUTH_FAILED", "Search provider rejected the credential");
      }
      if (response.status === 429) {
        await response.body?.cancel().catch(() => undefined);
        throw new SearchError("SEARCH_RATE_LIMITED", "Search provider rate limit reached");
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new SearchError(
          "SEARCH_UNAVAILABLE",
          `Search provider failed with HTTP ${response.status}`,
        );
      }

      let text: string;
      try {
        text = await readLimitedText(response, maxResponseBytes);
      } catch (error) {
        if (error instanceof SearchError) throw error;
        if (timedOut) {
          throw new SearchError("SEARCH_TIMEOUT", "Search provider request timed out");
        }
        if (signal?.aborted) {
          throw new SearchError("SEARCH_ABORTED", "Search was aborted");
        }
        throw new SearchError("SEARCH_UNAVAILABLE", "Search provider request failed");
      }
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new SearchError("SEARCH_INVALID_RESPONSE", "Search provider returned invalid JSON");
      }
      return parseProviderResults(config, payload, resultCount);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
    }
  };
}
