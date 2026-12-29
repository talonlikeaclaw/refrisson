import { EventEmitter } from "node:events";
import type { IncomingHttpHeaders, RequestOptions } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  type FetchResponseLike,
  type FetchTransport,
  isBlockedAddress,
  type LookupAddress,
  SAFE_FETCH_USER_AGENT,
  SafeFetchError,
  safeFetch,
} from "./safe-fetch.js";

class FakeRequest extends EventEmitter {
  ended = false;
  destroyed = false;
  private readonly onEnd: () => void;

  constructor(onEnd: () => void) {
    super();
    this.onEnd = onEnd;
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    queueMicrotask(this.onEnd);
  }

  destroy(): void {
    this.destroyed = true;
  }
}

interface RecordedRequest {
  url: URL;
  options: RequestOptions;
  request: FakeRequest;
}

type TransportHandler = (
  url: URL,
  options: RequestOptions,
  respond: (response: FetchResponseLike) => void,
  request: FakeRequest,
) => void;

function makeTransport(handler: TransportHandler): {
  transport: FetchTransport;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const transport: FetchTransport = (url, options, onResponse) => {
    let request: FakeRequest | undefined;
    request = new FakeRequest(() => handler(url, options, onResponse, request as FakeRequest));
    requests.push({ url, options, request });
    return request;
  };
  return { transport, requests };
}

function fakeResponse(
  statusCode: number,
  headers: IncomingHttpHeaders,
  chunks: string[] = [],
): FetchResponseLike {
  const stream = Readable.from(chunks.map((chunk) => Buffer.from(chunk))) as FetchResponseLike;
  stream.statusCode = statusCode;
  stream.headers = headers;
  return stream;
}

const publicLookup: (hostname: string) => Promise<LookupAddress[]> = async () => [
  { address: "93.184.216.34", family: 4 },
];

async function expectFetchError(
  promise: Promise<unknown>,
  code: SafeFetchError["code"],
): Promise<SafeFetchError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SafeFetchError);
    expect((error as SafeFetchError).code).toBe(code);
    return error as SafeFetchError;
  }
  throw new Error(`Expected SafeFetchError ${code}`);
}

describe("SSRF address checks", () => {
  it("blocks non-public IPv4 and IPv6 ranges", () => {
    const blocked = [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.0.2.1",
      "192.88.99.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "255.255.255.255",
      "::",
      "::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "64:ff9b::7f00:1",
      "64:ff9b:1::a9fe:a9fe",
      "100::1",
      "2001:db8::1",
      "2001::1",
      "2002:7f00:1::1",
      "not-an-address",
    ];
    for (const address of blocked) {
      expect(isBlockedAddress(address), address).toBe(true);
    }
  });

  it("allows public IPv4 and IPv6 addresses", () => {
    const allowed = [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      "2606:4700:4700::1111",
      "::ffff:8.8.8.8",
      "64:ff9b::808:808",
    ];
    for (const address of allowed) {
      expect(isBlockedAddress(address), address).toBe(false);
    }
  });
});

describe("safeFetch URL and DNS checks", () => {
  it("rejects invalid schemes, credentials, hostnames, and local addresses", async () => {
    const { transport, requests } = makeTransport(() => undefined);
    const cases: Array<[string, SafeFetchError["code"]]> = [
      ["http://example.com/", "INVALID_URL"],
      ["ftp://example.com/", "INVALID_URL"],
      ["file:///etc/passwd", "INVALID_URL"],
      ["https://user:pass@example.com/", "INVALID_URL"],
      [`https://example.com/${"a".repeat(2100)}`, "INVALID_URL"],
      ["https://localhost/", "BLOCKED_HOST"],
      ["https://app.localhost/", "BLOCKED_HOST"],
      ["https://127.0.0.1/", "BLOCKED_ADDRESS"],
      ["https://2130706433/", "BLOCKED_ADDRESS"],
      ["https://169.254.169.254/latest/meta-data/", "BLOCKED_ADDRESS"],
      ["https://[::1]/", "BLOCKED_ADDRESS"],
      ["https://[::ffff:127.0.0.1]/", "BLOCKED_ADDRESS"],
    ];
    for (const [url, code] of cases) {
      await expectFetchError(safeFetch(url, { transport }), code);
    }
    expect(requests).toHaveLength(0);
  });

  it("rejects DNS answers with blocked or mixed addresses", async () => {
    const { transport, requests } = makeTransport(() => undefined);
    const privateLookup = async (): Promise<LookupAddress[]> => [
      { address: "10.0.0.5", family: 4 },
    ];
    await expectFetchError(
      safeFetch("https://private.test/", { transport, lookup: privateLookup }),
      "BLOCKED_ADDRESS",
    );

    const mixedLookup = async (): Promise<LookupAddress[]> => [
      { address: "93.184.216.34", family: 4 },
      { address: "192.168.1.10", family: 4 },
    ];
    await expectFetchError(
      safeFetch("https://mixed.test/", { transport, lookup: mixedLookup }),
      "BLOCKED_ADDRESS",
    );

    const emptyLookup = async (): Promise<LookupAddress[]> => [];
    await expectFetchError(
      safeFetch("https://empty.test/", { transport, lookup: emptyLookup }),
      "DNS_FAILED",
    );

    const failingLookup = async (): Promise<LookupAddress[]> => {
      throw new Error("ENOTFOUND");
    };
    await expectFetchError(
      safeFetch("https://missing.test/", { transport, lookup: failingLookup }),
      "DNS_FAILED",
    );
    expect(requests).toHaveLength(0);
  });

  it("fetches allowed HTTPS text, pins the address, and sends no secrets", async () => {
    const lookup = async (hostname: string): Promise<LookupAddress[]> => {
      expect(hostname).toBe("public.test");
      return [{ address: "93.184.216.34", family: 4 }];
    };
    const { transport, requests } = makeTransport((_url, _options, respond) => {
      respond(
        fakeResponse(200, { "content-type": "text/html; charset=utf-8" }, ["<h1>", "Hi</h1>"]),
      );
    });

    const result = await safeFetch("https://public.test/page#part", {
      transport,
      lookup,
    });
    expect(result).toEqual({
      url: "https://public.test/page",
      status: 200,
      contentType: "text/html",
      body: "<h1>Hi</h1>",
    });
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request?.url.toString()).toBe("https://public.test/page");
    expect(request?.options.headers).toMatchObject({
      accept: "text/html, application/xhtml+xml, text/plain, text/markdown",
      "user-agent": SAFE_FETCH_USER_AGENT,
    });
    expect(request?.options.headers).not.toHaveProperty("authorization");
    expect(request?.options.headers).not.toHaveProperty("cookie");
    expect(request?.options.headers).not.toHaveProperty("referer");
    if (!request) throw new Error("Expected one recorded request");
    expect(request.options.lookup).toBeTypeOf("function");
    const pinned = await new Promise<{ address: string; family: number }>((resolve) => {
      (
        request.options.lookup as unknown as (
          hostname: string,
          options: object,
          callback: (error: Error | null, address: string, family: number) => void,
        ) => void
      )("public.test", {}, (_error, address, family) => resolve({ address, family }));
    });
    expect(pinned).toEqual({ address: "93.184.216.34", family: 4 });

    const pinnedAll = await new Promise<LookupAddress[]>((resolve) => {
      (
        request.options.lookup as unknown as (
          hostname: string,
          options: { all: true },
          callback: (error: Error | null, addresses: LookupAddress[]) => void,
        ) => void
      )("public.test", { all: true }, (_error, addresses) => resolve(addresses));
    });
    expect(pinnedAll).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("follows safe redirects and re-checks redirect targets", async () => {
    const lookup = async (hostname: string): Promise<LookupAddress[]> => {
      if (hostname === "internal.test") return [{ address: "10.0.0.9", family: 4 }];
      return [{ address: "93.184.216.34", family: 4 }];
    };
    const redirectTransport = makeTransport((url, _options, respond) => {
      if (url.hostname === "public.test") {
        respond(fakeResponse(302, { location: "https://other.test/final" }));
      } else {
        respond(fakeResponse(200, { "content-type": "text/plain" }, ["ok"]));
      }
    });
    const result = await safeFetch("https://public.test/start", {
      transport: redirectTransport.transport,
      lookup,
    });
    expect(result.url).toBe("https://other.test/final");
    expect(result.body).toBe("ok");
    expect(redirectTransport.requests.map((request) => request.url.hostname)).toEqual([
      "public.test",
      "other.test",
    ]);

    const privateRedirect = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(302, { location: "https://internal.test/secret" }));
    });
    await expectFetchError(
      safeFetch("https://public.test/start", {
        transport: privateRedirect.transport,
        lookup,
      }),
      "BLOCKED_ADDRESS",
    );
    expect(privateRedirect.requests).toHaveLength(1);

    const httpRedirect = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(302, { location: "http://other.test/final" }));
    });
    await expectFetchError(
      safeFetch("https://public.test/start", {
        transport: httpRedirect.transport,
        lookup,
      }),
      "INVALID_URL",
    );

    const missingLocation = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(302, {}));
    });
    await expectFetchError(
      safeFetch("https://public.test/start", {
        transport: missingLocation.transport,
        lookup,
      }),
      "REQUEST_FAILED",
    );

    const loop = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(302, { location: "/next" }));
    });
    await expectFetchError(
      safeFetch("https://public.test/start", {
        transport: loop.transport,
        lookup,
        maxRedirects: 2,
      }),
      "TOO_MANY_REDIRECTS",
    );
    expect(loop.requests).toHaveLength(3);
  });

  it("runs an optional domain policy callback before DNS and connect on the initial host and redirects", async () => {
    let lookupCalls = 0;
    const lookup = async (): Promise<LookupAddress[]> => {
      lookupCalls += 1;
      return [{ address: "93.184.216.34", family: 4 }];
    };
    const { transport, requests } = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(302, { location: "https://blocked.test/secret" }));
    });
    const initialBlocked = await expectFetchError(
      safeFetch("https://public.test/start", {
        transport,
        lookup,
        policy: (url) => url.hostname !== "public.test",
      }),
      "BLOCKED_HOST",
    );
    expect(initialBlocked.message).toBe("Web fetch blocked by domain policy");
    expect(lookupCalls).toBe(0);
    expect(requests).toHaveLength(0);

    const redirectBlocked = await expectFetchError(
      safeFetch("https://public.test/start", {
        transport,
        lookup,
        policy: (url) => url.hostname === "public.test",
      }),
      "BLOCKED_HOST",
    );
    expect(redirectBlocked.message).toBe("Web fetch blocked by domain policy");
    expect(lookupCalls).toBe(1);
    expect(requests.map((request) => request.url.hostname)).toEqual(["public.test"]);
  });

  it("enforces status, content type, size limit, timeout, abort, and transport errors", async () => {
    const statusFailure = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(500, { "content-type": "text/plain" }));
    });
    const statusError = await expectFetchError(
      safeFetch("https://public.test/", {
        transport: statusFailure.transport,
        lookup: publicLookup,
      }),
      "HTTP_ERROR",
    );
    expect(statusError.status).toBe(500);

    const typeFailure = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(200, { "content-type": "image/png" }));
    });
    await expectFetchError(
      safeFetch("https://public.test/", {
        transport: typeFailure.transport,
        lookup: publicLookup,
      }),
      "UNSUPPORTED_CONTENT_TYPE",
    );

    const jsonOk = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(200, { "content-type": "application/json" }, ['{"ok":true}']));
    });
    const jsonResult = await safeFetch("https://public.test/data", {
      transport: jsonOk.transport,
      lookup: publicLookup,
    });
    expect(jsonResult.status).toBe(200);
    expect(jsonResult.body).toBe('{"ok":true}');

    const headerSize = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(200, { "content-type": "text/plain", "content-length": "100" }, ["ok"]));
    });
    await expectFetchError(
      safeFetch("https://public.test/", {
        transport: headerSize.transport,
        lookup: publicLookup,
        maxBytes: 10,
      }),
      "RESPONSE_TOO_LARGE",
    );

    const streamSize = makeTransport((_url, _options, respond) => {
      respond(fakeResponse(200, { "content-type": "text/plain" }, ["1234", "5678"]));
    });
    await expectFetchError(
      safeFetch("https://public.test/", {
        transport: streamSize.transport,
        lookup: publicLookup,
        maxBytes: 5,
      }),
      "RESPONSE_TOO_LARGE",
    );

    const hanging = makeTransport(() => undefined);
    await expectFetchError(
      safeFetch("https://public.test/", {
        transport: hanging.transport,
        lookup: publicLookup,
        timeoutMs: 10,
      }),
      "TIMEOUT",
    );
    expect(hanging.requests[0]?.request.destroyed).toBe(true);

    const abortController = new AbortController();
    const aborting = makeTransport(() => undefined);
    const abortPromise = safeFetch("https://public.test/", {
      transport: aborting.transport,
      lookup: publicLookup,
      signal: abortController.signal,
      timeoutMs: 1000,
    });
    abortController.abort();
    await expectFetchError(abortPromise, "ABORTED");

    const transportError = makeTransport((_url, _options, _respond, request) => {
      request.emit("error", new Error("socket hang up"));
    });
    await expectFetchError(
      safeFetch("https://public.test/", {
        transport: transportError.transport,
        lookup: publicLookup,
      }),
      "REQUEST_FAILED",
    );
  });

  it("does not crash on a request error after response headers", async () => {
    const lateError = makeTransport((_url, _options, respond, request) => {
      const stream = new Readable({ read() {} }) as FetchResponseLike;
      stream.statusCode = 200;
      stream.headers = { "content-type": "text/plain" };
      respond(stream);
      request.emit("error", new Error("socket hang up"));
      stream.push(Buffer.from("ok"));
      stream.push(null);
    });
    const result = await safeFetch("https://public.test/", {
      transport: lateError.transport,
      lookup: publicLookup,
    });
    expect(result.status).toBe(200);
    expect(result.body).toBe("ok");
  });

  it("does not crash on a delayed request error after timeout destroy", async () => {
    const hanging = makeTransport(() => undefined);
    await expectFetchError(
      safeFetch("https://public.test/", {
        transport: hanging.transport,
        lookup: publicLookup,
        timeoutMs: 10,
      }),
      "TIMEOUT",
    );
    const request = hanging.requests[0]?.request;
    expect(request?.destroyed).toBe(true);
    request?.emit("error", new Error("socket hang up"));
  });
});
