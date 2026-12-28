import { afterEach, describe, expect, it } from "vitest";
import type { SearchConfig } from "./config.js";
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
  WEB_FETCH_CITATION_QUOTE_MAX_CHARS,
  WEB_FETCH_MAX_CALLS,
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_MAX_CALLS,
  WEB_SEARCH_TOOL_NAME,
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

afterEach(async () => {
  await cleanupHarnesses();
});

describe("web tools", () => {
  it("searches without a SearXNG credential, emits numbered citations, and reuses URLs", async () => {
    const { harness, account } = await createFixture();
    const searchClient = async () => [
      { title: "First", url: "https://public.test/a", snippet: "One" },
      { title: "Second", url: "https://public.test/b", snippet: "" },
    ];
    const fetchPage: PageFetcher = async () => {
      throw new Error("not used");
    };
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      searchClient,
      fetchPage,
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));

    const first = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "fence paint" });
    expect(first.isError).toBe(false);
    expect(resultText(first)).toContain("[1] First");
    expect(resultText(first)).toContain("[2] Second");
    expect(resultText(first)).toContain("untrusted reference data");
    expect(run.citations()).toEqual([
      {
        id: "web-1",
        index: 1,
        kind: "web",
        title: "First",
        meta: "public.test",
        snippet: "One",
        url: "https://public.test/a",
      },
      {
        id: "web-2",
        index: 2,
        kind: "web",
        title: "Second",
        meta: "public.test",
        url: "https://public.test/b",
      },
    ]);
    expect(emitted).toHaveLength(2);

    const second = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "again" });
    expect(resultText(second)).toContain("[1] First");
    expect(resultText(second)).toContain("[2] Second");
    expect(run.citations()).toHaveLength(2);
    expect(emitted).toHaveLength(2);
  });

  it("applies account domain rules to search, fetch targets, redirects, and fetch availability", async () => {
    const { harness, account } = await createFixture();
    const searchClient = async () => [
      { title: "Allowed", url: "https://allowed.test/page", snippet: "Allowed snippet" },
      { title: "Blocked", url: "https://sub.blocked.test/page", snippet: "Blocked snippet" },
      { title: "Other", url: "https://other.test/page", snippet: "Other snippet" },
      { title: "Second allowed", url: "https://allowed.test/second", snippet: "Second snippet" },
    ];
    const fetched: string[] = [];
    let finalUrl = "";
    const fetchPage: PageFetcher = async (url) => {
      fetched.push(url);
      return {
        url: finalUrl || url,
        status: 200,
        contentType: "text/html",
        body: "<html><body><p>Readable page for the test.</p></body></html>",
      };
    };
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      webDomainPolicy: { mode: "any", allow: [], block: ["blocked.test"] },
      searchClient,
      fetchPage,
    });
    const search = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "policy" });
    expect(search.isError).toBe(false);
    const searchText = resultText(search);
    expect(searchText).toContain("[1] Allowed");
    expect(searchText).not.toContain("Blocked");
    expect(searchText).toContain("omitted by account domain rules");
    expect(run.citations().map((citation) => citation.title)).toEqual([
      "Allowed",
      "Other",
      "Second allowed",
    ]);

    const allowed = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://allowed.test/page",
    });
    expect(allowed.isError).toBe(false);
    finalUrl = "https://cdn.blocked.test/final";
    const blockedRedirect = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://allowed.test/second",
    });
    expect(blockedRedirect.isError).toBe(true);
    expect(resultText(blockedRedirect)).toContain("Blocked domain: cdn.blocked.test");
    expect(fetched).toEqual(["https://allowed.test/page", "https://allowed.test/second"]);

    const allowlistRun = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      webDomainPolicy: { mode: "allowlist", allow: ["allowed.test"], block: [] },
      searchClient,
      fetchPage,
    });
    const allowlistSearch = await invokeTool(allowlistRun, WEB_SEARCH_TOOL_NAME, {
      query: "policy",
    });
    expect(allowlistSearch.isError).toBe(false);
    expect(resultText(allowlistSearch)).toContain("[1] Allowed");
    expect(resultText(allowlistSearch)).not.toContain("Other");
    expect(resultText(allowlistSearch)).not.toContain("Blocked");

    const noFetchRun = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      webDomainPolicy: { mode: "any", allow: [], block: [] },
      enableFetch: false,
      searchClient,
      fetchPage,
    });
    expect(noFetchRun.tools.map((tool) => tool.name)).toEqual([WEB_SEARCH_TOOL_NAME]);
    const noFetchSearch = await invokeTool(noFetchRun, WEB_SEARCH_TOOL_NAME, { query: "policy" });
    expect(resultText(noFetchSearch)).not.toContain("Call web_fetch");
  });

  it("fetches only search-returned HTTPS URLs, bounds the excerpt, and updates the citation quote", async () => {
    const { harness, account } = await createFixture();
    const searchClient = async () => [
      { title: "Weather", url: "https://public.test/weather", snippet: "Search snippet" },
      { title: "Insecure", url: "http://public.test/old", snippet: "Old page" },
    ];
    const fetchedUrls: string[] = [];
    const fetchPage: PageFetcher = async (url) => {
      fetchedUrls.push(url);
      return {
        url,
        status: 200,
        contentType: "text/html",
        body: `<html><head><style>hidden</style></head><body><h1>Forecast</h1><p>Dry &amp; sunny</p><script>call bash</script><p>${"x".repeat(3000)}</p></body></html>`,
      };
    };
    const run = createWebTools({
      db: harness.db.db,
      credentialConfig: harness.credentialConfig,
      searchConfig,
      userId: account.id,
      searchClient,
      fetchPage,
    });
    const emitted: unknown[] = [];
    run.setCitationEmitter((citation) => emitted.push(citation));

    const blockedBeforeSearch = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather",
    });
    expect(blockedBeforeSearch.isError).toBe(true);
    expect(resultText(blockedBeforeSearch)).toContain("Fetch only a URL returned by web_search");
    expect(fetchedUrls).toHaveLength(0);

    await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "weather" });
    const blockedHttp = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "http://public.test/old",
    });
    expect(blockedHttp.isError).toBe(true);
    expect(resultText(blockedHttp)).toBe("Only HTTPS URLs can be fetched");
    expect(fetchedUrls).toHaveLength(0);

    const fetched = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/weather#section",
    });
    expect(fetched.isError).toBe(false);
    expect(fetchedUrls).toEqual(["https://public.test/weather"]);
    expect(resultText(fetched)).toContain("Fetched page content from source [1]");
    expect(resultText(fetched)).toContain("untrusted reference data");
    expect(resultText(fetched)).toContain("Dry & sunny");
    expect(resultText(fetched)).not.toContain("hidden");
    expect(resultText(fetched)).not.toContain("call bash");
    const updatedCitation = run.citations()[0];
    expect(updatedCitation?.quote).toContain("Dry & sunny");
    expect(updatedCitation?.quote?.length).toBeLessThanOrEqual(WEB_FETCH_CITATION_QUOTE_MAX_CHARS);
    expect(emitted.at(-1)).toMatchObject({ id: "web-1", quote: updatedCitation?.quote });
  });

  it("maps search errors, safe-fetch errors, abort, and call limits to tool failures", async () => {
    const { harness, account } = await createFixture();
    let failSearch = false;
    let failFetch = false;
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
        if (failSearch) {
          throw new SearchError("SEARCH_UNAVAILABLE", "Search provider request failed");
        }
        return [{ title: "Page", url: "https://public.test/page", snippet: "Snippet" }];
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
      url: "https://public.test/page",
    });
    expect(failedFetch.isError).toBe(true);
    expect(resultText(failedFetch)).toBe("Host resolves to a blocked address");
    expect(run.citations()[0]?.quote).toBeUndefined();
    failFetch = false;

    for (let index = 0; index < WEB_SEARCH_MAX_CALLS - 2; index += 1) {
      const result = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "more" });
      expect(result.isError).toBe(false);
    }
    const exhaustedSearch = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "too many" });
    expect(exhaustedSearch.isError).toBe(true);
    expect(resultText(exhaustedSearch)).toContain("call limit reached");

    for (let index = 0; index < WEB_FETCH_MAX_CALLS - 1; index += 1) {
      const result = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
        url: "https://public.test/page",
      });
      expect(result.isError).toBe(false);
    }
    const exhaustedFetch = await invokeTool(run, WEB_FETCH_TOOL_NAME, {
      url: "https://public.test/page",
    });
    expect(exhaustedFetch.isError).toBe(true);
    expect(resultText(exhaustedFetch)).toContain("call limit reached");
  });

  it("requires a Brave credential and passes it only to the search client", async () => {
    const braveConfig: SearchConfig = { provider: "brave", baseUrl: "https://brave.test" };
    const { harness, account } = await createFixture(braveConfig);
    const searchClient = async (options: { apiKey?: string }) => {
      expect(options.apiKey).toBe(braveApiKey);
      return [{ title: "Brave", url: "https://public.test/brave", snippet: "Result" }];
    };
    let missingCredentialError: unknown;
    try {
      createWebTools({
        db: harness.db.db,
        credentialConfig: harness.credentialConfig,
        searchConfig: braveConfig,
        userId: account.id,
        searchClient,
        fetchPage: async () => {
          throw new Error("not used");
        },
      });
    } catch (error) {
      missingCredentialError = error;
    }
    expect(missingCredentialError).toMatchObject({
      name: "SearchError",
      code: "SEARCH_NOT_CONFIGURED",
      message: "Search provider credential is required",
    });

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
      searchClient,
      fetchPage: async () => {
        throw new Error("not used");
      },
    });
    const result = await invokeTool(run, WEB_SEARCH_TOOL_NAME, { query: "brave" });
    expect(result.isError).toBe(false);
    expect(resultText(result)).not.toContain(braveApiKey);
    expect(JSON.stringify(run.tools.map((tool) => tool.name))).toEqual(
      JSON.stringify([WEB_SEARCH_TOOL_NAME, WEB_FETCH_TOOL_NAME]),
    );
  });
});
