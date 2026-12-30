import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { SearchConfig } from "./config.js";
import { webPageCache, webPageUrls } from "./db/schema.js";
import { SafeFetchError } from "./safe-fetch.js";
import { SearchError } from "./search.js";
import {
  apiRequest,
  cleanupHarnesses,
  createHarness,
  type Harness,
  registerTestAccount,
  type TestAccount,
} from "./test/support.js";
import {
  createWebTools,
  type PageFetcher,
  WEB_FETCH_DEFAULT_LIMIT,
  WEB_FETCH_MANY_TOOL_NAME,
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_DEFAULT_COUNT,
  WEB_SEARCH_MAX_CALLS,
  WEB_SEARCH_TOOL_NAME,
  WEB_TURN_MAX_CACHED_REPLAYS,
  WEB_TURN_MAX_FETCHED_TOKENS,
  WEB_TURN_MAX_FETCHES,
  type WebToolRun,
} from "./web-tools.js";

const searchConfig: SearchConfig = {
  provider: "searxng",
  baseUrl: "https://search.test",
};
const braveApiKey = "unit";

async function createFixture(config: SearchConfig = searchConfig): Promise<{
  harness: Harness;
  account: TestAccount;
}> {
  const harness = await createHarness({ searchConfig: config });
  const account = await registerTestAccount(harness, { email: "owner@example.test" });
  return { harness, account };
}

async function createConversation(harness: Harness, account: TestAccount): Promise<string> {
  const response = await apiRequest(harness.app, "/api/conversations", {
    account,
    method: "POST",
    body: {},
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function invokeTool(
  run: WebToolRun,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const tool = run.tools.find((item) => item.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool.execute("call-1", args as never, signal, undefined, {} as never);
}

function resultText(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("");
}

function resultDetails(result: { details?: unknown }): Record<string, unknown> {
  return (result.details ?? {}) as Record<string, unknown>;
}

function sha256(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

afterEach(async () => {
  await cleanupHarnesses();
});

describe("web tools", () => {
  it("searches with paging, filters, dedupe, caching, and numbered citations", async () => {
    const { harness, account } = await createFixture();
    const calls: Array<Record<string, unknown>> = [];
    const searchClient = async (options: Record<string, unknown>) => {
      calls.push(options);
      const page = Number(options.page ?? 1);
      if (page === 1) {
        return [
          { title: "First", url: "https://www.public.test/a", snippet: "One" },
          { title: "Same host", url: "https://public.test/b", snippet: "Dup" },
          { title: "Second", url: "https://two.test/a", snippet: "" },
          { title: "Third", url: "https://three.test/a", snippet: "Three" },
          { title: "Fourth", url: "https://four.test/a", snippet: "Four" },
        ];
      }
      return [
        { title: "Repeat host", url: "https://public.test/again", snippet: "skip" },
        { title: "Fifth", url: "https://five.test/a", snippet: "Five" },
        { title: "Sixth", url: "https://six.test/a", snippet: "Six" },
      ];
    };
    const fetchPage: PageFetcher = async () => {
      throw new Error("not used");
    };
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      searchClient: searchClient as never,
      fetchPage,
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));

    const first = await invokeTool(run, WEB_SEARCH_TOOL_NAME, {
      query: "fence paint",
      count: 4,
      page: 1,
      engine: "brave",
      language: "EN-us",
      timeRange: "week",
      includeDomains: [
        "public.test",
        "two.test",
        "three.test",
        "four.test",
        "five.test",
        "six.test",
      ],
      excludeDomains: ["four.test"],
    });
    expect(first.isError).toBe(false);
    expect(resultText(first)).toContain("[1] First");
    expect(resultText(first)).not.toContain("Same host");
    expect(resultText(first)).toContain("[3] Third");
    expect(resultText(first)).not.toContain("Fourth");
    expect(resultText(first)).toContain("untrusted reference data");
    expect(resultDetails(first)).toMatchObject({
      provider: "searxng",
      engine: "brave",
      page: 1,
      nextPage: 2,
    });
    expect((resultDetails(first).results as unknown[]).length).toBe(3);
    expect(calls[0]).toMatchObject({
      query: "fence paint",
      count: 4,
      page: 1,
      engine: "brave",
      language: "en-US",
      timeRange: "week",
      includeDomains: [
        "public.test",
        "two.test",
        "three.test",
        "four.test",
        "five.test",
        "six.test",
      ],
      excludeDomains: ["four.test"],
    });
    expect(run.citations()).toEqual([
      {
        id: "web-1",
        index: 1,
        kind: "web",
        title: "First",
        meta: "www.public.test",
        snippet: "One",
        url: "https://www.public.test/a",
      },
      {
        id: "web-2",
        index: 2,
        kind: "web",
        title: "Second",
        meta: "two.test",
        url: "https://two.test/a",
      },
      {
        id: "web-3",
        index: 3,
        kind: "web",
        title: "Third",
        meta: "three.test",
        snippet: "Three",
        url: "https://three.test/a",
      },
    ]);
    expect(emitted).toHaveLength(3);

    // Repeating the same page reuses the cached selection without an upstream call.
    const repeated = await invokeTool(run, WEB_SEARCH_TOOL_NAME, {
      query: "fence paint",
      count: 4,
      page: 1,
      engine: "brave",
      language: "EN-us",
      timeRange: "week",
      includeDomains: [
        "public.test",
        "two.test",
        "three.test",
        "four.test",
        "five.test",
        "six.test",
      ],
      excludeDomains: ["four.test"],
    });
    expect(calls).toHaveLength(1);
    expect(resultDetails(repeated).cached).toBe(true);
    expect(run.citations()).toHaveLength(3);

    // Page two skips hosts shown on page one.
    const second = await invokeTool(run, WEB_SEARCH_TOOL_NAME, {
      query: "fence paint",
      count: 4,
      page: 2,
      engine: "brave",
      language: "EN-us",
      timeRange: "week",
      includeDomains: [
        "public.test",
        "two.test",
        "three.test",
        "four.test",
        "five.test",
        "six.test",
      ],
      excludeDomains: ["four.test"],
    });
    expect(second.isError).toBe(false);
    expect(resultText(second)).not.toContain("Repeat host");
    expect(resultText(second)).toContain("[4] Fifth");
    expect(resultText(second)).toContain("[5] Sixth");
    expect(resultDetails(second)).toMatchObject({ page: 2, nextPage: 3 });
  });

  it("drops search results blocked by operator domain policy and keeps block precedence", async () => {
    const config: SearchConfig = {
      provider: "searxng",
      baseUrl: "https://search.test",
      webFetchAllowDomains: ["allowed.test", "shared.test"],
      webFetchBlockDomains: ["blocked.shared.test"],
    };
    const { harness, account } = await createFixture(config);
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig: config,
      userId: account.id,
      searchClient: async () => [
        { title: "Allowed", url: "https://docs.allowed.test/a", snippet: "ok" },
        { title: "Not allowed", url: "https://other.test/a", snippet: "no" },
        { title: "Blocked sub", url: "https://blocked.shared.test/a", snippet: "no" },
        { title: "Shared", url: "https://shared.test/a", snippet: "ok" },
      ],
      fetchPage: async () => {
        throw new Error("not used");
      },
    });
    const search = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "policy" });
    expect(search.isError).toBe(false);
    const urls = (resultDetails(search).results as Array<{ url: string }>).map((item) => item.url);
    expect(urls).toEqual(["https://docs.allowed.test/a", "https://shared.test/a"]);
    const blockedFetch = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://blocked.shared.test/a",
    });
    expect(blockedFetch.isError).toBe(true);
    expect(resultText(blockedFetch)).toBe("Web fetch blocked by domain policy");
    expect(resultDetails(blockedFetch)).toMatchObject({ code: "BLOCKED_HOST" });
  });

  it("fetches eligible pasted URLs without search credentials, slices Markdown, and reuses excerpts", async () => {
    const { harness, account } = await createFixture();
    const _longMarkdown = [
      "# Forecast",
      "",
      "Intro paragraph before the section.",
      "",
      "## Detail section",
      "",
      `Dry & sunny with light wind. ${"More detail. ".repeat(150)}`,
      "",
      "[Local link](../other/page)",
    ].join("\n");
    const fetchedUrls: string[] = [];
    const fetchPage: PageFetcher = async (url) => {
      fetchedUrls.push(url);
      return {
        url,
        status: 200,
        contentType: "text/html",
        body: `<html><head><title>Forecast</title></head><body><h1>Forecast</h1><p>Intro paragraph before the section.</p><h2>Detail section</h2><p>Dry &amp; sunny with light wind. ${"More detail. ".repeat(150)}</p><p><a href="../other/page">Local link</a></p></body></html>`,
      };
    };
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig: {
        provider: "brave",
        baseUrl: "https://brave.test",
      },
      userId: account.id,
      fetchPage,
      seedTexts: ["Read https://public.test/weather?unit=c#section please."],
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));

    const blockedBeforeSearch = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/other",
    });
    expect(blockedBeforeSearch.isError).toBe(true);
    expect(resultText(blockedBeforeSearch)).toContain(
      "Fetch only a URL from this conversation or web_search results",
    );

    const blockedCredentials = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://user:pass@public.test/weather",
    });
    expect(blockedCredentials.isError).toBe(true);
    const blockedHttp = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "http://public.test/weather",
    });
    expect(blockedHttp.isError).toBe(true);
    expect(resultText(blockedHttp)).toBe("Only HTTPS URLs can be fetched");

    const fetched = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather?unit=c#section",
      limit: 100,
    });
    expect(fetched.isError).toBe(false);
    expect(fetchedUrls).toEqual(["https://public.test/weather?unit=c"]);
    const details = resultDetails(fetched);
    expect(details).toMatchObject({
      url: "https://public.test/weather?unit=c",
      title: "Forecast",
      offset: 0,
      nextOffset: 100,
      cached: false,
      citationIndex: 1,
    });
    expect(String(details.contentHash)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(String(resultText(fetched))).toContain("Fetched page content from source [1]");
    expect(String(resultText(fetched))).toContain("untrusted reference data");
    expect(String(resultText(fetched))).not.toContain("call bash");
    const excerpt = String(details.excerpt);
    expect(excerpt.length).toBe(100);
    expect(details.excerptHash).toBe(sha256(excerpt));
    expect(emitted).toHaveLength(1);
    expect(run.citations()[0]).toMatchObject({
      id: "web-1",
      index: 1,
      quote: excerpt,
      url: "https://public.test/weather?unit=c",
      excerptHash: sha256(excerpt),
    });

    // Next slice via offset.
    const next = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather?unit=c",
      offset: 100,
      limit: 100,
    });
    expect(next.isError).toBe(false);
    expect(resultDetails(next)).toMatchObject({ offset: 100, nextOffset: 200, cached: true });

    // Query match starts at the section heading within 400 characters.
    const queryFetch = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather?unit=c",
      query: "DRY & SUNNY",
      limit: 200,
    });
    expect(queryFetch.isError).toBe(false);
    expect(String(resultText(queryFetch))).toContain("## Detail section");
    expect(resultDetails(queryFetch).citationIndex).not.toBe(1);

    const noMatch = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather?unit=c",
      query: "not-present",
    });
    expect(noMatch.isError).toBe(true);
    expect(resultText(noMatch)).toContain("No readable match");
    const outOfRange = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather?unit=c",
      offset: 99999,
    });
    expect(outOfRange.isError).toBe(true);
    expect(resultText(outOfRange)).toContain("out of range");
    const combined = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather?unit=c",
      query: "dry",
      offset: 0,
    });
    expect(combined.isError).toBe(true);

    // Identical re-read reuses citation and returns a reference without injecting the excerpt again.
    const firstExcerpt = String(details.excerpt);
    const replay = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather?unit=c#other",
      limit: 100,
    });
    expect(replay.isError).toBe(false);
    expect(resultDetails(replay)).toMatchObject({
      citationIndex: details.citationIndex,
      excerptHash: details.excerptHash,
      cached: true,
    });
    expect(String(resultText(replay))).not.toContain(firstExcerpt);
    expect(fetchedUrls).toHaveLength(1);
  });

  it("supports web_fetch_many with mixed success, failures, and summaries", async () => {
    const { harness, account } = await createFixture();
    const fetchPage: PageFetcher = async (url) => {
      if (url.includes("missing")) {
        throw new SafeFetchError("HTTP_ERROR", "Fetch failed with HTTP 404", 404);
      }
      return {
        url,
        status: 200,
        contentType: "text/plain",
        body: `Title line for ${url}. Second sentence here.`,
      };
    };
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      fetchPage,
      seedTexts: ["https://public.test/one https://public.test/missing https://public.test/two"],
    });
    const many = await invokeTool(run, WEB_FETCH_MANY_TOOL_NAME, {
      items: [
        { url: "https://public.test/one" },
        { url: "https://public.test/missing" },
        { url: "https://public.test/two", limit: 100 },
      ],
    });
    expect(many.isError).toBe(false);
    const items = resultDetails(many).items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ url: "https://public.test/one" });
    expect(items[0]?.excerpt).toContain("Title line");
    expect(items[0]?.summary).toContain("http");
    expect(String(items[0]?.summary).length).toBeLessThanOrEqual(200);
    expect(items[1]).toMatchObject({
      url: "https://public.test/missing",
      code: "HTTP_ERROR",
      message: "Fetch failed with HTTP 404",
    });
    expect(items[2]).toMatchObject({ url: "https://public.test/two" });
    expect(run.citations()).toHaveLength(2);
  });

  it("overlaps web_fetch_many loads in waves but finalizes in input order", async () => {
    const { harness, account } = await createFixture();
    const started: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const threeStartedDeferred = Promise.withResolvers<void>();
    const threeStarted = threeStartedDeferred.promise;
    const gates = new Map<string, PromiseWithResolvers<void>>();
    const gateFor = (url: string) => {
      let gate = gates.get(url);
      if (!gate) {
        gate = Promise.withResolvers<void>();
        gates.set(url, gate);
      }
      return gate;
    };
    const fetchPage: PageFetcher = async (url) => {
      started.push(url);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (started.length === 3) threeStartedDeferred.resolve();
      await gateFor(url).promise;
      inFlight -= 1;
      return { url, status: 200, contentType: "text/plain", body: `Body text for ${url}.` };
    };
    const urls = ["a", "b", "c", "d"].map((name) => `https://public.test/${name}`);
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      fetchPage,
      seedTexts: [urls.join(" ")],
    });
    const emitted: Array<{ index: number }> = [];
    run.setCitationEmitter((citation) => emitted.push(citation));
    const pending = invokeTool(run, WEB_FETCH_MANY_TOOL_NAME, {
      items: urls.map((url) => ({ url })),
    });
    await threeStarted;
    expect(started).toEqual(urls.slice(0, 3));
    expect(maxInFlight).toBe(3);
    for (const url of [...urls.slice(0, 3)].reverse()) gateFor(url).resolve();
    const fourth = urls[3];
    if (fourth) gateFor(fourth).resolve();
    const result = await pending;
    expect(result.isError).toBe(false);
    const items = resultDetails(result).items as Array<Record<string, unknown>>;
    expect(items.map((item) => item.url)).toEqual(urls);
    expect(items.map((item) => item.citationIndex)).toEqual([1, 2, 3, 4]);
    expect(emitted.map((citation) => citation.index)).toEqual([1, 2, 3, 4]);
    expect(maxInFlight).toBe(3);
  });

  it("uses cache for duplicate wave items and retries after a failed download", async () => {
    const { harness, account } = await createFixture();
    const fetched: string[] = [];
    const fetchPage: PageFetcher = async (url) => {
      fetched.push(url);
      if (url.includes("bad")) {
        throw new SafeFetchError("HTTP_ERROR", "Fetch failed with HTTP 404", 404);
      }
      return { url, status: 200, contentType: "text/plain", body: `Body for ${url} unique.` };
    };
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      fetchPage,
      seedTexts: ["https://public.test/good https://public.test/bad"],
    });
    const many = await invokeTool(run, WEB_FETCH_MANY_TOOL_NAME, {
      items: [
        { url: "https://public.test/good" },
        { url: "https://public.test/bad" },
        { url: "https://public.test/good#section", query: "missing words" },
        { url: "https://public.test/bad#again" },
      ],
    });
    const items = resultDetails(many).items as Array<Record<string, unknown>>;
    expect(items[0]).toMatchObject({ ok: true, url: "https://public.test/good" });
    expect(items[1]).toMatchObject({ ok: false, code: "HTTP_ERROR" });
    expect(items[2]).toMatchObject({ ok: false, code: "NO_QUERY_MATCH" });
    expect(items[3]).toMatchObject({ ok: false, code: "HTTP_ERROR" });
    // good fetched once (duplicate served from cache), bad fetched twice (retry).
    expect(fetched.filter((url) => url.includes("good"))).toHaveLength(1);
    expect(fetched.filter((url) => url.includes("bad"))).toHaveLength(2);
  });

  it("does not start new fetches or emit citations after web_fetch_many abort", async () => {
    const { harness, account } = await createFixture();
    const started: string[] = [];
    const twoStartedDeferred = Promise.withResolvers<void>();
    const gateDeferred = Promise.withResolvers<void>();
    const fetchPage: PageFetcher = async (url) => {
      started.push(url);
      if (started.length === 2) twoStartedDeferred.resolve();
      await gateDeferred.promise;
      return { url, status: 200, contentType: "text/plain", body: `Body for ${url}.` };
    };
    const urls = ["a", "b", "c", "d"].map((name) => `https://public.test/${name}`);
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      fetchPage,
      seedTexts: [urls.join(" ")],
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));
    const controller = new AbortController();
    const pending = invokeTool(
      run,
      WEB_FETCH_MANY_TOOL_NAME,
      { items: urls.map((url) => ({ url })) },
      controller.signal,
    );
    await twoStartedDeferred.promise;
    controller.abort();
    gateDeferred.resolve();
    const result = await pending;
    const items = resultDetails(result).items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(4);
    expect(items.every((item) => item.code === "ABORTED")).toBe(true);
    expect(started).toHaveLength(3);
    expect(emitted).toEqual([]);
    expect(run.citations()).toEqual([]);
  });

  it("gives the last fetch attempt to the first eligible wave item and keeps cache hits free", async () => {
    const { harness, account } = await createFixture();
    const started: string[] = [];
    const fetchPage: PageFetcher = async (url) => {
      started.push(url);
      return { url, status: 200, contentType: "text/plain", body: `Body for ${url}.` };
    };
    const burned = Array.from({ length: 7 }, (_, i) => `https://public.test/burn${i}`);
    const firstBurned = burned[0];
    if (!firstBurned) throw new Error("fixture missing burned url");
    const cold1 = "https://public.test/cold1";
    const cold2 = "https://public.test/cold2";
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      fetchPage,
      seedTexts: [[...burned, cold1, cold2].join(" ")],
    });
    for (const url of burned) {
      const one = await invokeTool(run, WEB_FETCH_TOOL_NAME, { url });
      expect(one.isError).toBe(false);
    }
    const many = await invokeTool(run, WEB_FETCH_MANY_TOOL_NAME, {
      items: [{ url: cold1 }, { url: cold2 }, { url: firstBurned }],
    });
    const items = resultDetails(many).items as Array<Record<string, unknown>>;
    expect(items[0]).toMatchObject({ ok: true, url: cold1 });
    expect(items[1]).toMatchObject({ ok: false, code: "WEB_BUDGET_EXHAUSTED" });
    expect(items[2]).toMatchObject({ ok: true, url: firstBurned, cached: true });
    expect(started).not.toContain(cold2);
    expect(started.filter((url) => url === cold1)).toHaveLength(1);
  });

  it("maps search errors, safe-fetch errors, abort, and budget limits to tool failures", async () => {
    const { harness, account } = await createFixture();
    let failSearch = false;
    let failFetch = false;
    let searches = 0;
    const fetchPage: PageFetcher = async (url) => {
      if (failFetch)
        throw new SafeFetchError("BLOCKED_ADDRESS", "Host resolves to a blocked address");
      return { url, status: 200, contentType: "text/plain", body: "Page text" };
    };
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      searchClient: async () => {
        searches += 1;
        if (failSearch) {
          throw new SearchError("SEARCH_UNAVAILABLE", "Search provider request failed");
        }
        return [{ title: "Page", url: `https://public.test/page${searches}`, snippet: "Snippet" }];
      },
      fetchPage,
    });

    failSearch = true;
    const failedSearch = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "fail" });
    expect(failedSearch.isError).toBe(true);
    expect(resultText(failedSearch)).toBe("Search provider request failed");
    expect(run.citations()).toEqual([]);
    failSearch = false;

    const aborted = new AbortController();
    aborted.abort();
    const abortedSearch = await invokeTool(
      run,
      WEB_SEARCH_TOOL_NAME,
      { query: "abort" },
      aborted.signal,
    );
    expect(abortedSearch.isError).toBe(true);
    expect(resultText(abortedSearch)).toBe("Web search was aborted");

    await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "ok" });
    failFetch = true;
    const failedFetch = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/page2",
    });
    expect(failedFetch.isError).toBe(true);
    expect(resultText(failedFetch)).toBe("Host resolves to a blocked address");
    failFetch = false;

    for (let index = 0; index < WEB_SEARCH_MAX_CALLS - 2; index += 1) {
      const result = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: `more${index}` });
      expect(result.isError).toBe(false);
    }
    const exhaustedSearch = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "too many" });
    expect(exhaustedSearch.isError).toBe(true);
    expect(resultText(exhaustedSearch)).toBe("Web turn budget exhausted: searches.");
    expect(resultDetails(exhaustedSearch)).toMatchObject({
      code: "WEB_BUDGET_EXHAUSTED",
    });

    // Fetch budget is separate from search budget.
    const fetchRun = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      fetchPage,
      seedTexts: [
        "https://public.test/f1 https://public.test/f2 https://public.test/f3 https://public.test/f4 https://public.test/f5 https://public.test/f6 https://public.test/f7 https://public.test/f8 https://public.test/f9",
      ],
    });
    for (let index = 1; index <= WEB_TURN_MAX_FETCHES; index += 1) {
      const result = await invokeTool(fetchRun, WEB_FETCH_TOOL_NAME, {
        url: `https://public.test/f${index}`,
      });
      expect(result.isError).toBe(false);
    }
    const exhaustedFetch = await invokeTool(fetchRun, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/f9",
    });
    expect(exhaustedFetch.isError).toBe(true);
    expect(resultText(exhaustedFetch)).toBe("Web turn budget exhausted: fetches.");
  });

  it("enforces fetched-token budgets and serves identical re-reads free after exhaustion", async () => {
    const { harness, account } = await createFixture();
    const large = "😀".repeat(4000);
    let networkCalls = 0;
    const fetchPage: PageFetcher = async (url) => {
      networkCalls += 1;
      return {
        url,
        status: 200,
        contentType: "text/plain",
        body: `${url} ${large}`,
      };
    };
    const urls = Array.from({ length: 5 }, (_, index) => `https://public.test/long${index}`);
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      fetchPage,
      seedTexts: [urls.join(" ")],
    });
    const first = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: urls[0] ?? "",
      limit: 4000,
    });
    expect(first.isError).toBe(false);
    const firstIndex = resultDetails(first).citationIndex;
    const firstHash = resultDetails(first).excerptHash;
    let exhausted = false;
    for (const url of urls.slice(1)) {
      const result = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
        url,
        limit: 4000,
      });
      if (result.isError) {
        expect(resultText(result)).toBe("Web turn budget exhausted: fetched tokens.");
        expect(resultDetails(result)).toMatchObject({ code: "WEB_BUDGET_EXHAUSTED" });
        exhausted = true;
        break;
      }
    }
    expect(exhausted).toBe(true);
    const networkBeforeReplay = networkCalls;
    expect(resultDetails(first).usage).toMatchObject({
      fetchedTokens: { limit: WEB_TURN_MAX_FETCHED_TOKENS },
      cachedReplays: { limit: WEB_TURN_MAX_CACHED_REPLAYS },
    });

    const replay = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: urls[0] ?? "",
      limit: 4000,
    });
    expect(replay.isError).toBe(false);
    expect(resultDetails(replay)).toMatchObject({
      citationIndex: firstIndex,
      excerptHash: firstHash,
      cached: true,
    });
    expect(networkCalls).toBe(networkBeforeReplay);
    expect(networkCalls).toBeLessThanOrEqual(WEB_TURN_MAX_FETCHES);
  });

  it("uses a bounded SQLite cache for normal chats and no cache for incognito", async () => {
    const { harness, account } = await createFixture();
    const conversationId = await createConversation(harness, account);
    const otherConversationId = await createConversation(harness, account);
    let networkCalls = 0;
    let now = new Date("2026-12-19T10:00:00.000Z");
    const fetchPage: PageFetcher = async (url) => {
      networkCalls += 1;
      return {
        url,
        status: 200,
        contentType: "text/html",
        body: `<html><head><title>Page ${networkCalls}</title></head><body><p>${url} body text.</p></body></html>`,
      };
    };
    const seedTexts = Array.from({ length: 13 }, (_, index) => `https://public.test/page${index}`);
    const runNormal = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      conversationId,
      persistCache: true,
      fetchPage,
      now: () => now,
      seedTexts: [seedTexts.join(" ")],
    });
    await invokeTool(runNormal, WEB_FETCH_TOOL_NAME, { url: seedTexts[0] });
    expect(networkCalls).toBe(1);
    const cacheRows = harness.db.db.select().from(webPageCache).all();
    expect(cacheRows).toHaveLength(1);
    expect(cacheRows[0]?.markdown).toContain("https://public.test/page0 body text.");
    expect(
      harness.db.db
        .select()
        .from(webPageUrls)
        .where(eq(webPageUrls.conversationId, conversationId))
        .all(),
    ).toHaveLength(1);

    const runSameConversation = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      conversationId,
      persistCache: true,
      fetchPage,
      now: () => now,
      seedTexts: [seedTexts.join(" ")],
    });
    const cached = await invokeTool(runSameConversation, WEB_FETCH_TOOL_NAME, {
      url: seedTexts[0],
    });
    expect(cached.isError).toBe(false);
    expect(resultDetails(cached).cached).toBe(true);
    expect(networkCalls).toBe(1);

    // Another conversation in the same account starts cold.
    const runOtherConversation = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      conversationId: otherConversationId,
      persistCache: true,
      fetchPage,
      now: () => now,
      seedTexts: [seedTexts.join(" ")],
    });
    const cold = await invokeTool(runOtherConversation, WEB_FETCH_TOOL_NAME, {
      url: seedTexts[0],
    });
    expect(cold.isError).toBe(false);
    expect(resultDetails(cold).cached).toBe(false);
    expect(networkCalls).toBe(2);

    // URL mapping expires 24 hours after fetch.
    now = new Date("2026-12-20T11:00:00.000Z");
    const runExpired = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      conversationId,
      persistCache: true,
      fetchPage,
      now: () => now,
      seedTexts: [seedTexts.join(" ")],
    });
    const expired = await invokeTool(runExpired, WEB_FETCH_TOOL_NAME, {
      url: seedTexts[0],
    });
    expect(expired.isError).toBe(false);
    expect(resultDetails(expired).cached).toBe(false);
    expect(networkCalls).toBe(3);

    // Incognito-style run uses only in-turn memory and writes no cache rows.
    const beforeRows = harness.db.db.select().from(webPageCache).all().length;
    const incognitoRun = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      conversationId: "ephemeral-not-in-db",
      persistCache: false,
      fetchPage,
      now: () => now,
      seedTexts: ["https://public.test/incognito"],
    });
    await invokeTool(incognitoRun, WEB_FETCH_TOOL_NAME, { url: "https://public.test/incognito" });
    expect(harness.db.db.select().from(webPageCache).all().length).toBe(beforeRows);

    // Cache keeps at most 12 page contents and 24 URL aliases.
    for (let batch = 0; batch < 4; batch += 1) {
      const batchUrls = Array.from({ length: 8 }, (_, index) => {
        const overall = batch * 8 + index;
        return `https://public.test/alias${overall}`;
      });
      const batchRun = createWebTools({
        db: harness.db.db,
        credentialConfig: harness.credentialConfig,
        searchConfig,
        userId: account.id,
        conversationId,
        persistCache: true,
        fetchPage,
        now: () => now,
        seedTexts: [batchUrls.join(" ")],
      });
      for (const url of batchUrls) {
        await invokeTool(batchRun, WEB_FETCH_TOOL_NAME, { url });
      }
    }
    const cachedPages = harness.db.db
      .select()
      .from(webPageCache)
      .where(eq(webPageCache.conversationId, conversationId))
      .all();
    const aliases = harness.db.db
      .select()
      .from(webPageUrls)
      .where(eq(webPageUrls.conversationId, conversationId))
      .all();
    expect(cachedPages.length).toBeLessThanOrEqual(12);
    expect(aliases.length).toBeLessThanOrEqual(24);
  });

  it("requires a Brave credential only when searching and still allows pasted URL fetches", async () => {
    const braveConfig: SearchConfig = { provider: "brave", baseUrl: "https://brave.test" };
    const { harness, account } = await createFixture(braveConfig);
    const searchClient = async (options: { apiKey?: string }) => {
      expect(options.apiKey).toBe(braveApiKey);
      return [{ title: "Brave", url: "https://public.test/brave", snippet: "Result" }];
    };
    const fetchPage: PageFetcher = async (url) => ({
      url,
      status: 200,
      contentType: "text/plain",
      body: "Pasted page body.",
    });
    const runNoKey = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig: braveConfig,
      userId: account.id,
      searchClient,
      fetchPage,
      seedTexts: ["https://public.test/pasted"],
    });
    const failedSearch = await invokeTool(runNoKey, WEB_SEARCH_TOOL_NAME, { query: "brave" });
    expect(failedSearch.isError).toBe(true);
    expect(resultText(failedSearch)).toBe("Search provider credential is required");
    const fetched = await invokeTool(runNoKey, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/pasted",
    });
    expect(fetched.isError).toBe(false);
    expect(resultText(fetched)).toContain("untrusted reference data");

    const response = await apiRequest(harness.app, "/api/providers/credentials", {
      account,
      method: "POST",
      body: { provider: "brave", apiKey: braveApiKey },
    });
    expect(response.status).toBe(201);
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig: braveConfig,
      userId: account.id,
      searchClient: searchClient as never,
      fetchPage,
    });
    const result = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "brave" });
    expect(result.isError).toBe(false);
    expect(resultText(result)).not.toContain(braveApiKey);
    expect(run.tools.map((tool) => tool.name)).toEqual([
      WEB_SEARCH_TOOL_NAME,
      WEB_FETCH_TOOL_NAME,
      WEB_FETCH_MANY_TOOL_NAME,
    ]);
    expect(WEB_SEARCH_DEFAULT_COUNT).toBe(3);
    expect(WEB_FETCH_DEFAULT_LIMIT).toBe(2000);
  });
});
