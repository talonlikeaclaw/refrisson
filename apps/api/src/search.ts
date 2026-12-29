import { type WebSearchResult, webSearchResultSchema } from "@refrisson/shared";
import { z } from "zod";
import type { SearchConfig } from "./config.js";
import { canonicalHostname, hostMatchesDomain, normalizeDomainName } from "./domains.js";

export const SEARCH_TIMEOUT_MS = 10_000;
export const SEARCH_MAX_RESPONSE_BYTES = 1024 * 1024;
export const SEARCH_QUERY_MAX_LENGTH = 400;
export const SEARCH_DEFAULT_COUNT = 5;
export const SEARCH_MAX_COUNT = 20;
export const SEARCH_MIN_PAGE = 1;
export const SEARCH_MAX_PAGE = 10;
export const SEARCH_MAX_DOMAIN_FILTERS = 10;
export const SEARCH_RAW_NONEMPTY = Symbol.for("refrisson.searchRawNonempty");

const SEARCH_USER_AGENT = "Refrisson/0.1 (self-hosted assistant; web_search)";
const FRESHNESS: Record<SearchTimeRange, string> = {
  day: "pd",
  week: "pw",
  month: "pm",
  year: "py",
};

export type SearchTimeRange = "day" | "week" | "month" | "year";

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
  page?: number;
  engine?: string;
  language?: string;
  timeRange?: SearchTimeRange;
  includeDomains?: string[];
  excludeDomains?: string[];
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
  unresponsive_engines: z.array(z.unknown()).optional(),
});

function endpointUrl(baseUrl: string, path: string, params: Record<string, string>): URL {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${path}`;
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url;
}

export function normalizeSearchLanguage(value: string): string | null {
  const match = /^([A-Za-z]{2,3})(?:-([A-Za-z]{2}))?$/.exec(value.trim());
  if (!match) return null;
  const base = (match[1] ?? "").toLowerCase();
  const region = match[2]?.toUpperCase();
  return region ? `${base}-${region}` : base;
}

export function normalizeSearchEngine(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 40) return null;
  if (!/^[a-z0-9 -]+$/.test(trimmed)) return null;
  return trimmed.replace(/\s+/g, " ");
}

function normalizeDomainFilters(values: string[] | undefined, label: string): string[] {
  if (values === undefined) return [];
  if (!Array.isArray(values)) throw new SearchError("SEARCH_INVALID_QUERY", `${label} are invalid`);
  if (values.length > SEARCH_MAX_DOMAIN_FILTERS) {
    throw new SearchError(
      "SEARCH_INVALID_QUERY",
      `${label} are limited to ${SEARCH_MAX_DOMAIN_FILTERS} domains`,
    );
  }
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== "string")
      throw new SearchError("SEARCH_INVALID_QUERY", `${label} are invalid`);
    const domain = normalizeDomainName(value);
    if (!domain)
      throw new SearchError("SEARCH_INVALID_QUERY", `${label} contain an invalid domain`);
    if (!result.includes(domain)) result.push(domain);
  }
  return result;
}

function parseTimeRange(value: unknown): SearchTimeRange | undefined {
  if (value === undefined) return undefined;
  if (value === "day" || value === "week" || value === "month" || value === "year") return value;
  throw new SearchError("SEARCH_INVALID_QUERY", "Search time range is invalid");
}

function attachRawMeta(results: WebSearchResult[], rawNonEmpty: boolean): WebSearchResult[] {
  Object.defineProperty(results, SEARCH_RAW_NONEMPTY, {
    value: rawNonEmpty,
    enumerable: false,
    configurable: true,
  });
  return results;
}

export function searchResultsHadRawResponse(results: readonly WebSearchResult[]): boolean {
  const meta = (results as unknown as Record<symbol, unknown>)[SEARCH_RAW_NONEMPTY];
  if (typeof meta === "boolean") return meta;
  return results.length > 0;
}

function normalizeResults(
  raw: RawSearchResult[],
  options: { count: number; includeDomains: string[]; excludeDomains: string[] },
): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const seenHosts = new Set<string>();
  for (const item of raw) {
    if (results.length >= options.count) break;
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
    const host = canonicalHostname(parsedUrl.hostname);
    if (options.includeDomains.length > 0) {
      if (!options.includeDomains.some((domain) => hostMatchesDomain(host, domain))) continue;
    }
    if (options.excludeDomains.some((domain) => hostMatchesDomain(host, domain))) continue;
    if (seenHosts.has(host)) continue;
    seenHosts.add(host);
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

function engineUnavailable(payload: unknown, engine: string): boolean {
  if (!payload || typeof payload !== "object") return false;
  const raw = (payload as { unresponsive_engines?: unknown }).unresponsive_engines;
  if (!Array.isArray(raw)) return false;
  const target = engine.toLowerCase();
  return raw.some((item) => {
    if (Array.isArray(item)) {
      return typeof item[0] === "string" && item[0].toLowerCase().includes(target);
    }
    if (typeof item === "string") return item.toLowerCase().includes(target);
    return false;
  });
}

function parseProviderResults(
  config: SearchConfig,
  payload: unknown,
  options: {
    count: number;
    engine?: string;
    includeDomains: string[];
    excludeDomains: string[];
  },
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
    const normalized = normalizeResults(raw, options);
    return attachRawMeta(normalized, raw.length > 0);
  }

  const parsed = searxngResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new SearchError(
      "SEARCH_INVALID_RESPONSE",
      "Search provider returned an invalid response",
    );
  }
  if (options.engine && engineUnavailable(payload, options.engine)) {
    throw new SearchError("SEARCH_UNAVAILABLE", `Search engine ${options.engine} is unavailable`);
  }
  const raw = parsed.data.results.map((result) => ({
    title: result.title,
    url: result.url,
    snippet: result.content ?? "",
  }));
  const normalized = normalizeResults(raw, options);
  return attachRawMeta(normalized, raw.length > 0);
}

export function createSearchClient(
  config: SearchConfig,
  options: SearchClientOptions = {},
): SearchClient {
  const timeoutMs = options.timeoutMs ?? SEARCH_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? SEARCH_MAX_RESPONSE_BYTES;

  return async ({
    query,
    count,
    page,
    engine,
    language,
    timeRange,
    includeDomains,
    excludeDomains,
    apiKey,
    signal,
  }) => {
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
    const pageNumber = page === undefined ? 1 : Math.trunc(page);
    if (
      !Number.isInteger(pageNumber) ||
      pageNumber < SEARCH_MIN_PAGE ||
      pageNumber > SEARCH_MAX_PAGE
    ) {
      throw new SearchError(
        "SEARCH_INVALID_QUERY",
        `Search page must be between ${SEARCH_MIN_PAGE} and ${SEARCH_MAX_PAGE}`,
      );
    }
    const normalizedEngine = engine === undefined ? undefined : normalizeSearchEngine(engine);
    if (engine !== undefined && !normalizedEngine) {
      throw new SearchError("SEARCH_INVALID_QUERY", "Search engine is invalid");
    }
    if (config.provider === "brave" && normalizedEngine && normalizedEngine !== "brave") {
      throw new SearchError(
        "SEARCH_INVALID_QUERY",
        "Search engine is not available for the Brave provider",
      );
    }
    const normalizedLanguage =
      language === undefined ? undefined : normalizeSearchLanguage(language);
    if (language !== undefined && !normalizedLanguage) {
      throw new SearchError("SEARCH_INVALID_QUERY", "Search language is invalid");
    }
    const normalizedTimeRange = parseTimeRange(timeRange);
    const include = normalizeDomainFilters(includeDomains, "Include domains");
    const exclude = normalizeDomainFilters(excludeDomains, "Exclude domains");
    const credential = apiKey?.trim() || undefined;
    if (config.provider === "brave" && !credential) {
      throw new SearchError("SEARCH_NOT_CONFIGURED", "Search provider credential is required");
    }
    const siteClauses = [
      ...include.map((domain) => `site:${domain}`),
      ...exclude.map((domain) => `-site:${domain}`),
    ];
    const providerQuery = [normalizedQuery, ...siteClauses].join(" ");

    const url =
      config.provider === "brave"
        ? endpointUrl(config.baseUrl, "/web/search", {
            q: providerQuery,
            count: String(resultCount),
            offset: String(pageNumber - 1),
            ...(normalizedLanguage
              ? { search_lang: normalizedLanguage.split("-")[0] ?? normalizedLanguage }
              : {}),
            ...(normalizedTimeRange ? { freshness: FRESHNESS[normalizedTimeRange] } : {}),
          })
        : endpointUrl(config.baseUrl, "/search", {
            q: providerQuery,
            format: "json",
            pageno: String(pageNumber),
            ...(normalizedLanguage ? { language: normalizedLanguage } : {}),
            ...(normalizedTimeRange ? { time_range: normalizedTimeRange } : {}),
            ...(normalizedEngine ? { engines: normalizedEngine } : {}),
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
      return parseProviderResults(config, payload, {
        count: resultCount,
        ...(normalizedEngine ? { engine: normalizedEngine } : {}),
        includeDomains: include,
        excludeDomains: exclude,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
    }
  };
}
