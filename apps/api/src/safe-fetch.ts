import { lookup as dnsLookup } from "node:dns/promises";
import type { IncomingHttpHeaders, RequestOptions } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { Readable } from "node:stream";

export const SAFE_FETCH_TIMEOUT_MS = 10_000;
export const SAFE_FETCH_MAX_BYTES = 2 * 1024 * 1024;
export const SAFE_FETCH_MAX_REDIRECTS = 5;
export const SAFE_FETCH_USER_AGENT = "Refrisson/0.1 (self-hosted assistant; web_fetch)";

const MAX_URL_LENGTH = 2048;
const ALLOWED_CONTENT_TYPES: Record<string, true> = {
  "text/html": true,
  "text/plain": true,
  "text/markdown": true,
  "application/json": true,
  "application/xhtml+xml": true,
};
const REDIRECT_STATUSES: Record<number, true> = {
  301: true,
  302: true,
  303: true,
  307: true,
  308: true,
};

export type SafeFetchErrorCode =
  | "INVALID_URL"
  | "BLOCKED_HOST"
  | "BLOCKED_ADDRESS"
  | "DNS_FAILED"
  | "TOO_MANY_REDIRECTS"
  | "HTTP_ERROR"
  | "UNSUPPORTED_CONTENT_TYPE"
  | "RESPONSE_TOO_LARGE"
  | "TIMEOUT"
  | "ABORTED"
  | "REQUEST_FAILED";

export class SafeFetchError extends Error {
  readonly code: SafeFetchErrorCode;
  readonly status?: number;

  constructor(code: SafeFetchErrorCode, message: string, status?: number) {
    super(message);
    this.name = "SafeFetchError";
    this.code = code;
    this.status = status;
  }
}

export interface LookupAddress {
  address: string;
  family: 4 | 6;
}

export type HostLookup = (hostname: string) => Promise<LookupAddress[]>;

export interface FetchResponseLike extends Readable {
  statusCode?: number;
  headers: IncomingHttpHeaders;
}

export interface FetchRequestLike {
  on(event: "error", listener: (error: Error) => void): unknown;
  off(event: "error", listener: (error: Error) => void): unknown;
  end(): void;
  destroy(error?: Error): void;
}

export type FetchTransport = (
  url: URL,
  options: RequestOptions,
  onResponse: (response: FetchResponseLike) => void,
) => FetchRequestLike;

export type SafeFetchPolicy = (url: URL) => boolean;

export interface SafeFetchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  lookup?: HostLookup;
  transport?: FetchTransport;
  policy?: SafeFetchPolicy;
}

export interface SafeFetchResult {
  url: string;
  status: number;
  contentType: string;
  body: string;
}

interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

function parseIPv4(address: string): [number, number, number, number] | null {
  if (isIP(address) !== 4) return null;
  const parts = address.split(".").map(Number);
  if (parts.length !== 4) return null;
  const [a, b, c, d] = parts;
  if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
  return [a, b, c, d];
}

function parseHexGroups(input: string): number[] | null {
  if (input.length === 0) return [];
  const groups: number[] = [];
  for (const part of input.split(":")) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

function parseIPv6(address: string): number[] | null {
  let input = address.trim();
  if (input.startsWith("[") && input.endsWith("]")) {
    input = input.slice(1, -1);
  }
  const zoneIndex = input.indexOf("%");
  if (zoneIndex !== -1) input = input.slice(0, zoneIndex);

  if (input.includes(".")) {
    const lastColon = input.lastIndexOf(":");
    if (lastColon === -1) return null;
    const v4 = parseIPv4(input.slice(lastColon + 1));
    if (!v4) return null;
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    input = `${input.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const doubleColon = input.indexOf("::");
  let groups: number[];
  if (doubleColon !== -1) {
    if (input.indexOf("::", doubleColon + 2) !== -1) return null;
    const left = parseHexGroups(input.slice(0, doubleColon));
    const right = parseHexGroups(input.slice(doubleColon + 2));
    if (!left || !right) return null;
    const total = left.length + right.length;
    if (total > 7) return null;
    groups = [...left, ...Array.from({ length: 8 - total }, () => 0), ...right];
  } else {
    const parsed = parseHexGroups(input);
    if (parsed?.length !== 8) return null;
    groups = parsed;
  }
  return groups.length === 8 ? groups : null;
}

function isBlockedIPv4(address: string): boolean {
  const parsed = parseIPv4(address);
  if (!parsed) return true;
  const [a, b, c] = parsed;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isBlockedIPv4Groups(high: number, low: number): boolean {
  return isBlockedIPv4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
}

function isBlockedIPv6(address: string): boolean {
  const groups = parseIPv6(address);
  if (!groups) return true;
  const g0 = groups[0] ?? 0;
  const g1 = groups[1] ?? 0;
  const g2 = groups[2] ?? 0;
  const g3 = groups[3] ?? 0;
  const g4 = groups[4] ?? 0;
  const g5 = groups[5] ?? 0;
  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;

  if (g0 === 0) {
    if (g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return isBlockedIPv4Groups(g6, g7);
    }
    return true;
  }
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isBlockedIPv4Groups(g6, g7);
  }
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 1) return true;
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  if (g0 === 0x2001) {
    if (g1 === 0x0000 || g1 === 0x0db8) return true;
    if ((g1 & 0xfff0) === 0x0010 || (g1 & 0xfff0) === 0x0020) return true;
  }
  if (g0 === 0x2002) return true;
  if ((g0 & 0xfe00) === 0xfc00) return true;
  if ((g0 & 0xffc0) === 0xfe80) return true;
  if ((g0 & 0xffc0) === 0xfec0) return true;
  if ((g0 & 0xff00) === 0xff00) return true;
  return false;
}

export function isBlockedAddress(address: string): boolean {
  const cleaned = address.trim().replace(/^\[|\]$/g, "");
  const family = isIP(cleaned);
  if (family === 4) return isBlockedIPv4(cleaned);
  if (family === 6) return isBlockedIPv6(cleaned);
  return true;
}

function normalizeHost(url: URL): string {
  const hostname = url.hostname;
  const unbracketed =
    hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  return unbracketed.toLowerCase().replace(/\.$/, "");
}

function parseFetchUrl(input: string | URL): URL {
  const raw = typeof input === "string" ? input.trim() : input.toString();
  if (raw.length === 0 || raw.length > MAX_URL_LENGTH) {
    throw new SafeFetchError("INVALID_URL", "URL is invalid");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError("INVALID_URL", "URL is invalid");
  }
  if (url.protocol !== "https:") {
    throw new SafeFetchError("INVALID_URL", "Only HTTPS URLs are allowed");
  }
  if (url.username || url.password) {
    throw new SafeFetchError("INVALID_URL", "URL credentials are not allowed");
  }
  if (!url.hostname) {
    throw new SafeFetchError("INVALID_URL", "URL is invalid");
  }
  url.hash = "";
  return url;
}

async function defaultLookup(hostname: string): Promise<LookupAddress[]> {
  const addresses = await dnsLookup(hostname, { all: true, verbatim: true });
  return addresses.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  }));
}

function defaultTransport(
  url: URL,
  options: RequestOptions,
  onResponse: (response: FetchResponseLike) => void,
): FetchRequestLike {
  return https.request(url, options, (response) => onResponse(response));
}

function abortError(signal: AbortSignal): SafeFetchError {
  return signal.reason instanceof SafeFetchError
    ? signal.reason
    : new SafeFetchError("ABORTED", "Fetch was aborted");
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  const guarded = deferred<T>();
  const onAbort = () => guarded.reject(abortError(signal));
  signal.addEventListener("abort", onAbort, { once: true });
  promise.then(
    (value) => {
      signal.removeEventListener("abort", onAbort);
      guarded.resolve(value);
    },
    (error: unknown) => {
      signal.removeEventListener("abort", onAbort);
      guarded.reject(error);
    },
  );
  return guarded.promise;
}

async function resolveSafeAddress(url: URL, lookup: HostLookup): Promise<PinnedAddress> {
  const host = normalizeHost(url);
  if (!host || host === "localhost" || host.endsWith(".localhost")) {
    throw new SafeFetchError("BLOCKED_HOST", "Host is not allowed");
  }
  const literalFamily = isIP(host);
  if (literalFamily === 4 || literalFamily === 6) {
    if (isBlockedAddress(host)) {
      throw new SafeFetchError("BLOCKED_ADDRESS", "Address is not allowed");
    }
    return { address: host, family: literalFamily };
  }

  let addresses: LookupAddress[];
  try {
    addresses = await lookup(host);
  } catch {
    throw new SafeFetchError("DNS_FAILED", "Host could not be resolved");
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new SafeFetchError("DNS_FAILED", "Host could not be resolved");
  }
  for (const entry of addresses) {
    if (!entry || typeof entry.address !== "string" || isBlockedAddress(entry.address)) {
      throw new SafeFetchError("BLOCKED_ADDRESS", "Host resolves to a blocked address");
    }
  }
  const chosen = addresses.find((entry) => entry.family === 4) ?? addresses[0];
  if (!chosen) {
    throw new SafeFetchError("DNS_FAILED", "Host could not be resolved");
  }
  const family = isIP(chosen.address);
  if (family !== 4 && family !== 6) {
    throw new SafeFetchError("DNS_FAILED", "Host could not be resolved");
  }
  return { address: chosen.address, family };
}

function pinnedLookup(address: PinnedAddress): RequestOptions["lookup"] {
  return ((_hostname: string, options: unknown, callback: (...args: unknown[]) => void) => {
    const wantsAll =
      typeof options === "object" &&
      options !== null &&
      "all" in options &&
      (options as { all?: unknown }).all === true;
    if (wantsAll) {
      callback(null, [{ address: address.address, family: address.family }]);
    } else {
      callback(null, address.address, address.family);
    }
  }) as RequestOptions["lookup"];
}

function requestOnce(
  url: URL,
  address: PinnedAddress,
  transport: FetchTransport,
  signal: AbortSignal,
): Promise<{ status: number; headers: IncomingHttpHeaders; stream: FetchResponseLike }> {
  const result = deferred<{
    status: number;
    headers: IncomingHttpHeaders;
    stream: FetchResponseLike;
  }>();
  if (signal.aborted) {
    result.reject(abortError(signal));
    return result.promise;
  }
  {
    let settled = false;
    let request: FetchRequestLike | undefined;

    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
    };
    const fail = (error: SafeFetchError) => {
      if (settled) return;
      settled = true;
      cleanup();
      result.reject(error);
    };
    const onAbort = () => {
      request?.destroy();
      fail(abortError(signal));
    };
    const onError = () => {
      fail(
        signal.aborted
          ? abortError(signal)
          : new SafeFetchError("REQUEST_FAILED", "Fetch request failed"),
      );
    };

    const options: RequestOptions = {
      method: "GET",
      headers: {
        accept: "text/html, application/xhtml+xml, text/plain, text/markdown",
        "user-agent": SAFE_FETCH_USER_AGENT,
      },
      lookup: pinnedLookup(address),
    };

    try {
      request = transport(url, options, (response) => {
        if (settled) {
          response.destroy();
          return;
        }
        settled = true;
        cleanup();
        result.resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          stream: response,
        });
      });
    } catch {
      fail(new SafeFetchError("REQUEST_FAILED", "Fetch request failed"));
      return result.promise;
    }
    // Keep the error listener for the request's lifetime: removing it when
    // response headers arrive leaves a later socket reset (e.g. mid-body
    // ECONNRESET) as an unhandled 'error' event that crashes the process.
    // onError is a no-op once settled, so late errors are swallowed and the
    // response stream remains the source of truth for the body.
    request.on("error", onError);
    if (!settled) {
      signal.addEventListener("abort", onAbort, { once: true });
      request.end();
    }
  }
  return result.promise;
}

function readLimitedBody(stream: Readable, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  const result = deferred<Buffer>();
  if (signal.aborted) {
    stream.destroy();
    result.reject(abortError(signal));
    return result.promise;
  }
  {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const cleanup = () => {
      stream.off("data", onData);
      stream.off("end", onEnd);
      stream.off("error", onError);
      signal.removeEventListener("abort", onAbort);
    };
    const fail = (error: SafeFetchError) => {
      if (settled) return;
      settled = true;
      cleanup();
      stream.destroy();
      result.reject(error);
    };
    const onData = (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        fail(new SafeFetchError("RESPONSE_TOO_LARGE", "Response body is too large"));
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      result.resolve(Buffer.concat(chunks));
    };
    const onError = () => {
      fail(
        signal.aborted
          ? abortError(signal)
          : new SafeFetchError("REQUEST_FAILED", "Fetch response failed"),
      );
    };
    const onAbort = () => fail(abortError(signal));

    stream.on("data", onData);
    stream.on("end", onEnd);
    stream.on("error", onError);
    signal.addEventListener("abort", onAbort, { once: true });
  }
  return result.promise;
}

function headerValue(headers: IncomingHttpHeaders, name: string): string | string[] | undefined {
  return headers[name.toLowerCase()];
}

function contentTypeOf(headers: IncomingHttpHeaders): string {
  const raw = headerValue(headers, "content-type");
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value?.split(";")[0]?.trim().toLowerCase() ?? "";
}

function locationOf(headers: IncomingHttpHeaders): string | null {
  const raw = headerValue(headers, "location");
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function contentLengthOf(headers: IncomingHttpHeaders): number | null {
  const raw = headerValue(headers, "content-length");
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export async function safeFetch(
  input: string | URL,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const lookup = options.lookup ?? defaultLookup;
  const transport = options.transport ?? defaultTransport;
  const timeoutMs = options.timeoutMs ?? SAFE_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? SAFE_FETCH_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? SAFE_FETCH_MAX_REDIRECTS;
  const controller = new AbortController();
  const callerSignal = options.signal;
  const abortFromCaller = () =>
    controller.abort(new SafeFetchError("ABORTED", "Fetch was aborted"));
  if (callerSignal) {
    if (callerSignal.aborted) {
      throw new SafeFetchError("ABORTED", "Fetch was aborted");
    }
    callerSignal.addEventListener("abort", abortFromCaller, { once: true });
  }
  const timer = setTimeout(() => {
    controller.abort(new SafeFetchError("TIMEOUT", "Fetch timed out"));
  }, timeoutMs);

  try {
    let currentUrl = parseFetchUrl(input);
    let redirects = 0;

    for (;;) {
      if (options.policy && !options.policy(currentUrl)) {
        throw new SafeFetchError("BLOCKED_HOST", "Web fetch blocked by domain policy");
      }
      const address = await withAbort(resolveSafeAddress(currentUrl, lookup), controller.signal);
      const response = await requestOnce(currentUrl, address, transport, controller.signal);

      if (Object.hasOwn(REDIRECT_STATUSES, response.status)) {
        const location = locationOf(response.headers);
        response.stream.destroy();
        if (!location) {
          throw new SafeFetchError("REQUEST_FAILED", "Redirect response has no location");
        }
        if (redirects >= maxRedirects) {
          throw new SafeFetchError("TOO_MANY_REDIRECTS", "Too many redirects");
        }
        redirects += 1;
        let next: URL;
        try {
          next = new URL(location, currentUrl);
        } catch {
          throw new SafeFetchError("INVALID_URL", "Redirect URL is invalid");
        }
        currentUrl = parseFetchUrl(next);
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        response.stream.destroy();
        throw new SafeFetchError(
          "HTTP_ERROR",
          `Fetch failed with HTTP ${response.status}`,
          response.status,
        );
      }

      const contentType = contentTypeOf(response.headers);
      if (!Object.hasOwn(ALLOWED_CONTENT_TYPES, contentType)) {
        response.stream.destroy();
        throw new SafeFetchError(
          "UNSUPPORTED_CONTENT_TYPE",
          "Response content type is not allowed",
        );
      }

      const contentLength = contentLengthOf(response.headers);
      if (contentLength !== null && contentLength > maxBytes) {
        response.stream.destroy();
        throw new SafeFetchError("RESPONSE_TOO_LARGE", "Response body is too large");
      }

      const body = await readLimitedBody(response.stream, maxBytes, controller.signal);
      return {
        url: currentUrl.toString(),
        status: response.status,
        contentType,
        body: body.toString("utf8"),
      };
    }
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  }
}
