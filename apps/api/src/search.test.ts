import { once } from "node:events";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { loadSearchConfig } from "./config.js";
import { createSearchClient, SearchError } from "./search.js";

interface RecordedSearchRequest {
  method?: string;
  url: URL;
  headers: IncomingHttpHeaders;
}

interface MockSearchServer {
  baseUrl: string;
  requests: RecordedSearchRequest[];
}

type SearchHandler = (
  request: RecordedSearchRequest,
  response: ServerResponse,
) => void | Promise<void>;

const servers: Server[] = [];

async function startSearchServer(handler: SearchHandler): Promise<MockSearchServer> {
  const requests: RecordedSearchRequest[] = [];
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    request.resume();
    const recorded: RecordedSearchRequest = {
      method: request.method,
      url: new URL(request.url ?? "/", "http://localhost"),
      headers: request.headers,
    };
    requests.push(recorded);
    try {
      await handler(recorded, response);
    } catch {
      response.destroy();
    }
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mock search server did not bind a TCP port");
  }
  servers.push(server);
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests };
}

function jsonResponse(response: ServerResponse, body: unknown, status = 200): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function expectSearchError(
  promise: Promise<unknown>,
  code: SearchError["code"],
): Promise<SearchError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SearchError);
    expect((error as SearchError).code).toBe(code);
    return error as SearchError;
  }
  throw new Error(`Expected SearchError ${code}`);
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => {
      server.closeAllConnections();
      const closed = once(server, "close");
      server.close();
      await closed;
    }),
  );
});

describe("search config", () => {
  it("defaults to Brave, accepts overrides, and validates values", () => {
    expect(loadSearchConfig({})).toEqual({
      provider: "brave",
      baseUrl: "https://api.search.brave.com/res/v1",
    });
    expect(
      loadSearchConfig({ SEARCH_PROVIDER: "brave", SEARCH_BASE_URL: "https://search.test/v1/" }),
    ).toEqual({ provider: "brave", baseUrl: "https://search.test/v1" });
    expect(
      loadSearchConfig({ SEARCH_PROVIDER: "searxng", SEARCH_BASE_URL: "http://127.0.0.1:8080/" }),
    ).toEqual({ provider: "searxng", baseUrl: "http://127.0.0.1:8080" });

    expect(() => loadSearchConfig({ SEARCH_PROVIDER: "searxng" })).toThrow(
      "SEARCH_BASE_URL is required",
    );
    expect(() => loadSearchConfig({ SEARCH_PROVIDER: "other" })).toThrow("SEARCH_PROVIDER");
    expect(() => loadSearchConfig({ SEARCH_BASE_URL: "ftp://search.test" })).toThrow(
      "http or https",
    );
    expect(() => loadSearchConfig({ SEARCH_BASE_URL: "https://user:pass@search.test" })).toThrow(
      "credentials",
    );
    expect(() => loadSearchConfig({ SEARCH_BASE_URL: "https://search.test/?q=1" })).toThrow(
      "query",
    );
  });
});

describe("search client", () => {
  it("calls Brave with the expected query and headers and normalizes results", async () => {
    const server = await startSearchServer((_request, response) => {
      jsonResponse(response, {
        web: {
          results: [
            {
              title: "  Example   Page ",
              url: "https://example.com/page",
              description: "Snippet  one",
            },
            { title: "Bad scheme", url: "ftp://example.com/file", description: "ignore" },
            { title: "", url: "https://empty.test/", description: "ignore" },
            { title: "Second", url: "http://example.org", description: null },
            { title: "Third", url: "https://example.net/", description: "three" },
          ],
        },
      });
    });
    const client = createSearchClient(
      { provider: "brave", baseUrl: `${server.baseUrl}/res/v1` },
      { timeoutMs: 1000 },
    );

    const results = await client({ query: "  weather  saturday  ", count: 2, apiKey: "brave-key" });
    expect(results).toEqual([
      { title: "Example Page", url: "https://example.com/page", snippet: "Snippet one" },
      { title: "Second", url: "http://example.org/", snippet: "" },
    ]);

    expect(server.requests).toHaveLength(1);
    const request = server.requests[0];
    expect(request?.method).toBe("GET");
    expect(request?.url.pathname).toBe("/res/v1/web/search");
    expect(request?.url.searchParams.get("q")).toBe("weather saturday");
    expect(request?.url.searchParams.get("count")).toBe("2");
    expect(request?.headers["x-subscription-token"]).toBe("brave-key");
    expect(request?.headers.accept).toBe("application/json");
    expect(request?.headers["user-agent"]).toContain("Refrisson");
  });

  it("clamps result count, requires a Brave credential, and validates the query", async () => {
    const server = await startSearchServer((_request, response) => {
      jsonResponse(response, { web: { results: [] } });
    });
    const client = createSearchClient({ provider: "brave", baseUrl: server.baseUrl });

    await expectSearchError(client({ query: "x" }), "SEARCH_NOT_CONFIGURED");
    await expectSearchError(client({ query: "   ", apiKey: "key" }), "SEARCH_INVALID_QUERY");
    await expectSearchError(
      client({ query: "x".repeat(401), apiKey: "key" }),
      "SEARCH_INVALID_QUERY",
    );
    expect(server.requests).toHaveLength(0);

    await client({ query: "first", count: 100, apiKey: "key" });
    await client({ query: "second", count: 0, apiKey: "key" });
    expect(server.requests[0]?.url.searchParams.get("count")).toBe("10");
    expect(server.requests[1]?.url.searchParams.get("count")).toBe("1");
  });

  it("calls SearXNG without requiring a key and drops invalid result URLs", async () => {
    const server = await startSearchServer((_request, response) => {
      jsonResponse(response, {
        results: [
          { title: "A result", url: "https://a.test/", content: "  snippet  " },
          { title: "Bad", url: "javascript:alert(1)", content: "ignore" },
        ],
      });
    });
    const client = createSearchClient({ provider: "searxng", baseUrl: server.baseUrl });

    const results = await client({ query: "garden paint", count: 3 });
    expect(results).toEqual([{ title: "A result", url: "https://a.test/", snippet: "snippet" }]);
    const request = server.requests[0];
    expect(request?.url.pathname).toBe("/search");
    expect(request?.url.searchParams.get("q")).toBe("garden paint");
    expect(request?.url.searchParams.get("format")).toBe("json");
    expect(request?.headers["x-subscription-token"]).toBeUndefined();
    expect(request?.headers.authorization).toBeUndefined();
  });

  it("maps provider failures to typed errors without leaking the credential", async () => {
    const apiKey = "secret-search-key-123";
    const cases: Array<[number, SearchError["code"]]> = [
      [401, "SEARCH_AUTH_FAILED"],
      [403, "SEARCH_AUTH_FAILED"],
      [429, "SEARCH_RATE_LIMITED"],
      [500, "SEARCH_UNAVAILABLE"],
    ];
    for (const [status, code] of cases) {
      const server = await startSearchServer((_request, response) => {
        jsonResponse(response, { error: `echo ${apiKey}` }, status);
      });
      const client = createSearchClient({ provider: "brave", baseUrl: server.baseUrl });
      const error = await expectSearchError(client({ query: "x", apiKey }), code);
      expect(error.message).not.toContain(apiKey);
    }

    const badJsonServer = await startSearchServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end("not json");
    });
    const badJsonClient = createSearchClient({
      provider: "brave",
      baseUrl: badJsonServer.baseUrl,
    });
    await expectSearchError(badJsonClient({ query: "x", apiKey }), "SEARCH_INVALID_RESPONSE");

    const badSchemaServer = await startSearchServer((_request, response) => {
      jsonResponse(response, { web: { results: "not-an-array" } });
    });
    const badSchemaClient = createSearchClient({
      provider: "brave",
      baseUrl: badSchemaServer.baseUrl,
    });
    await expectSearchError(badSchemaClient({ query: "x", apiKey }), "SEARCH_INVALID_RESPONSE");

    const oversizedServer = await startSearchServer((_request, response) => {
      jsonResponse(response, {
        web: {
          results: [{ title: "Long", url: "https://example.com/", description: "x".repeat(100) }],
        },
      });
    });
    const oversizedClient = createSearchClient(
      { provider: "brave", baseUrl: oversizedServer.baseUrl },
      { maxResponseBytes: 32 },
    );
    await expectSearchError(oversizedClient({ query: "x", apiKey }), "SEARCH_INVALID_RESPONSE");
  });

  it("returns clear errors for timeout, abort, and redirects", async () => {
    // Real timer: the client timeout must abort a live HTTP response body read.
    const slowServer = await startSearchServer(async (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"web":{"results":[');
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (!response.destroyed) response.end("]}}");
    });
    const slowClient = createSearchClient(
      { provider: "brave", baseUrl: slowServer.baseUrl },
      { timeoutMs: 10 },
    );
    await expectSearchError(slowClient({ query: "slow", apiKey: "key" }), "SEARCH_TIMEOUT");

    const abortServer = await startSearchServer(() => undefined);
    const abortClient = createSearchClient(
      { provider: "brave", baseUrl: abortServer.baseUrl },
      { timeoutMs: 1000 },
    );
    const controller = new AbortController();
    const abortPromise = abortClient({ query: "abort", apiKey: "key", signal: controller.signal });
    controller.abort();
    await expectSearchError(abortPromise, "SEARCH_ABORTED");

    const redirectServer = await startSearchServer((_request, response) => {
      response.writeHead(302, { location: "https://elsewhere.test/" });
      response.end();
    });
    const redirectClient = createSearchClient({
      provider: "brave",
      baseUrl: redirectServer.baseUrl,
    });
    await expectSearchError(
      redirectClient({ query: "redirect", apiKey: "key" }),
      "SEARCH_UNAVAILABLE",
    );
  });
});
