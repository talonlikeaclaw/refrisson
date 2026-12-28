import { isIP } from "node:net";
import path from "node:path";

export interface DataConfig {
  dataDir: string;
  databasePath: string;
  vaultRoot: string;
  workspaceRoot: string;
  workspaceRequireMountMarker: boolean;
}

export interface AuthConfig {
  baseURL: string;
  origin: string;
  rpID: string;
  rpName: string;
  appName: string;
  secret: string;
  trustedOrigins: string[];
  useSecureCookies: boolean;
  trustedProxyHeaders: boolean;
  ipAddressHeaders: string[];
  trustedProxies: string[];
}

export interface CredentialConfig {
  masterKey: Buffer;
  keyVersion: number;
  previousMasterKeys: Record<number, Buffer>;
  providerBaseUrls: Record<string, string>;
  defaultProvider: string;
  defaultModel: string;
}

export interface UsageConfig {
  monthlyCapTokens: number | null;
  providerMonthlyCapTokens: Record<string, number>;
}

export type SearchProviderName = "brave" | "searxng";

export interface SearchConfig {
  provider: SearchProviderName;
  baseUrl: string;
}

const DEFAULT_SEARCH_BASE_URLS: Record<SearchProviderName, string | null> = {
  brave: "https://api.search.brave.com/res/v1",
  searxng: null,
};

const BASE64_32_BYTE_KEY = /^[A-Za-z0-9+/]{43}=?$/;
const PROVIDER_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

function decodeMasterKey(value: string, label: string): Buffer {
  if (!BASE64_32_BYTE_KEY.test(value)) {
    throw new Error(`${label} must be a base64-encoded 32-byte key`);
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new Error(`${label} must be a base64-encoded 32-byte key`);
  }
  return key;
}

function loadMasterKey(raw: string | undefined): Buffer {
  const value = raw?.trim();
  if (!value) throw new Error("CREDENTIAL_MASTER_KEY is required");
  return decodeMasterKey(value, "CREDENTIAL_MASTER_KEY");
}

function loadPreviousMasterKeys(
  raw: string | undefined,
  currentVersion: number,
): Record<number, Buffer> {
  if (!raw?.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("CREDENTIAL_PREVIOUS_MASTER_KEYS must be a JSON object");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("CREDENTIAL_PREVIOUS_MASTER_KEYS must be a JSON object");
  }

  const result: Record<number, Buffer> = {};
  for (const [rawVersion, value] of Object.entries(parsed)) {
    if (!/^[1-9]\d*$/.test(rawVersion)) {
      throw new Error(`CREDENTIAL_PREVIOUS_MASTER_KEYS has an invalid key version: ${rawVersion}`);
    }
    const version = Number(rawVersion);
    if (!Number.isSafeInteger(version)) {
      throw new Error(`CREDENTIAL_PREVIOUS_MASTER_KEYS has an invalid key version: ${rawVersion}`);
    }
    if (version === currentVersion) {
      throw new Error(
        `CREDENTIAL_PREVIOUS_MASTER_KEYS must not include CREDENTIAL_KEY_VERSION ${version}`,
      );
    }
    const label = `CREDENTIAL_PREVIOUS_MASTER_KEYS entry for version ${version}`;
    if (typeof value !== "string") {
      throw new Error(`${label} must be a base64-encoded 32-byte key`);
    }
    result[version] = decodeMasterKey(value.trim(), label);
  }
  return result;
}

function loadProviderBaseUrls(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("PROVIDER_BASE_URLS must be a JSON object");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("PROVIDER_BASE_URLS must be a JSON object");
  }

  const result: Record<string, string> = {};
  for (const [provider, value] of Object.entries(parsed)) {
    if (!PROVIDER_NAME.test(provider)) {
      throw new Error(`PROVIDER_BASE_URLS has an invalid provider name: ${provider}`);
    }
    if (typeof value !== "string") {
      throw new Error(`PROVIDER_BASE_URLS entry for ${provider} must be a URL string`);
    }
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`PROVIDER_BASE_URLS entry for ${provider} must be an absolute URL`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error(`PROVIDER_BASE_URLS entry for ${provider} must use http or https`);
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error(
        `PROVIDER_BASE_URLS entry for ${provider} must not have credentials, query, or hash`,
      );
    }
    result[provider] = url.toString().replace(/\/+$/, "");
  }
  return result;
}

export function loadCredentialConfig(env: NodeJS.ProcessEnv = process.env): CredentialConfig {
  const keyVersionRaw = env.CREDENTIAL_KEY_VERSION?.trim();
  const keyVersion = keyVersionRaw ? Number(keyVersionRaw) : 1;
  if (!Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new Error("CREDENTIAL_KEY_VERSION must be a positive integer");
  }
  const defaultProvider = env.DEFAULT_PROVIDER?.trim() || "opencode-go";
  if (!PROVIDER_NAME.test(defaultProvider)) {
    throw new Error("DEFAULT_PROVIDER must be a lowercase provider name");
  }
  const defaultModel = env.DEFAULT_MODEL?.trim() || "deepseek-v4.1-flash";
  if (!MODEL_NAME.test(defaultModel)) {
    throw new Error("DEFAULT_MODEL must be a model ID");
  }
  return {
    masterKey: loadMasterKey(env.CREDENTIAL_MASTER_KEY),
    keyVersion,
    previousMasterKeys: loadPreviousMasterKeys(env.CREDENTIAL_PREVIOUS_MASTER_KEYS, keyVersion),
    providerBaseUrls: loadProviderBaseUrls(env.PROVIDER_BASE_URLS),
    defaultProvider,
    defaultModel,
  };
}

function loadMonthlyCap(raw: string | undefined, label: string): number | null {
  const value = raw?.trim();
  if (!value) return null;
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`${label} must be a positive integer`);
  }
  const cap = Number(value);
  if (!Number.isSafeInteger(cap)) {
    throw new Error(`${label} must be a positive integer`);
  }
  return cap;
}

function loadProviderMonthlyCaps(raw: string | undefined): Record<string, number> {
  if (!raw?.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("PROVIDER_MONTHLY_USAGE_CAP_TOKENS must be a JSON object");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("PROVIDER_MONTHLY_USAGE_CAP_TOKENS must be a JSON object");
  }

  const result: Record<string, number> = {};
  for (const [provider, value] of Object.entries(parsed)) {
    if (!PROVIDER_NAME.test(provider)) {
      throw new Error(
        `PROVIDER_MONTHLY_USAGE_CAP_TOKENS has an invalid provider name: ${provider}`,
      );
    }
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
      throw new Error(
        `PROVIDER_MONTHLY_USAGE_CAP_TOKENS entry for ${provider} must be a positive integer`,
      );
    }
    result[provider] = value;
  }
  return result;
}

export function loadUsageConfig(env: NodeJS.ProcessEnv = process.env): UsageConfig {
  return {
    monthlyCapTokens: loadMonthlyCap(env.MONTHLY_USAGE_CAP_TOKENS, "MONTHLY_USAGE_CAP_TOKENS"),
    providerMonthlyCapTokens: loadProviderMonthlyCaps(env.PROVIDER_MONTHLY_USAGE_CAP_TOKENS),
  };
}

export function loadSearchConfig(env: NodeJS.ProcessEnv = process.env): SearchConfig {
  const providerRaw = env.SEARCH_PROVIDER?.trim() || "brave";
  if (providerRaw !== "brave" && providerRaw !== "searxng") {
    throw new Error("SEARCH_PROVIDER must be brave or searxng");
  }
  const provider = providerRaw;
  const baseUrlInput = env.SEARCH_BASE_URL?.trim() || DEFAULT_SEARCH_BASE_URLS[provider];
  if (!baseUrlInput) {
    throw new Error(`SEARCH_BASE_URL is required for provider ${provider}`);
  }
  let url: URL;
  try {
    url = new URL(baseUrlInput);
  } catch {
    throw new Error("SEARCH_BASE_URL must be an absolute URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("SEARCH_BASE_URL must use http or https");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("SEARCH_BASE_URL must not have credentials, query, or hash");
  }
  return { provider, baseUrl: url.toString().replace(/\/+$/, "") };
}

function normalizeOrigin(value: string, label: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} must be an absolute URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${label} must use http or https`);
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${label} must be an origin without a path, query, or hash`);
  }
  return url.origin;
}

export function loadDataConfig(env: NodeJS.ProcessEnv = process.env): DataConfig {
  const dataDir = path.resolve(env.DATA_DIR ?? "./data");
  const databasePath = env.DATABASE_PATH
    ? path.resolve(env.DATABASE_PATH)
    : path.join(dataDir, "refrisson.sqlite");
  const vaultRoot = env.VAULT_ROOT ? path.resolve(env.VAULT_ROOT) : path.join(dataDir, "vaults");
  const workspaceRoot = env.WORKSPACE_ROOT
    ? path.resolve(env.WORKSPACE_ROOT)
    : path.join(dataDir, "workspaces");
  const markerRaw = env.WORKSPACE_REQUIRE_MOUNT_MARKER?.trim().toLowerCase();
  if (markerRaw && markerRaw !== "true" && markerRaw !== "false") {
    throw new Error("WORKSPACE_REQUIRE_MOUNT_MARKER must be true or false");
  }
  const workspaceRequireMountMarker =
    markerRaw === "true" || (markerRaw !== "false" && workspaceRoot === "/workspaces");

  return { dataDir, databasePath, vaultRoot, workspaceRoot, workspaceRequireMountMarker };
}

export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  const baseOriginInput =
    env.APP_ORIGIN ?? (nodeEnv === "production" ? undefined : "http://localhost:5173");
  if (!baseOriginInput) {
    throw new Error("APP_ORIGIN is required in production");
  }
  const origin = normalizeOrigin(baseOriginInput, "APP_ORIGIN");
  const baseURL = origin;

  const secret =
    env.BETTER_AUTH_SECRET ??
    (nodeEnv === "production" ? undefined : "refrisson-development-secret-change-me");
  if (!secret || secret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must be set to at least 32 characters");
  }

  const configuredOrigins = (
    env.AUTH_TRUSTED_ORIGINS ? env.AUTH_TRUSTED_ORIGINS.split(",") : [origin]
  )
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => normalizeOrigin(value, "AUTH_TRUSTED_ORIGINS"));
  const trustedOrigins = [origin];
  for (const value of configuredOrigins) {
    if (!trustedOrigins.includes(value)) trustedOrigins.push(value);
  }

  const originURL = new URL(origin);
  const rpID = env.PASSKEY_RP_ID?.trim() || originURL.hostname;
  if (!rpID || rpID.includes("://") || rpID.includes("/") || /\s/.test(rpID)) {
    throw new Error("PASSKEY_RP_ID must be a hostname");
  }
  if (isIP(rpID.replace(/^\[|\]$/g, "")) !== 0) {
    throw new Error(
      "PASSKEY_RP_ID must be a domain name, not an IP address; use localhost for local development",
    );
  }
  if (originURL.hostname !== rpID && !originURL.hostname.endsWith(`.${rpID}`)) {
    throw new Error("PASSKEY_RP_ID must match APP_ORIGIN host or a parent domain");
  }

  const configuredIpAddressHeaders = (env.AUTH_IP_ADDRESS_HEADERS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  const trustedProxies = (env.AUTH_TRUSTED_PROXIES ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  const appName = env.APP_NAME?.trim() || "Refrisson";
  return {
    baseURL,
    origin,
    rpID,
    rpName: appName,
    appName,
    secret,
    trustedOrigins,
    useSecureCookies: originURL.protocol === "https:",
    trustedProxyHeaders: env.AUTH_TRUSTED_PROXY_HEADERS === "true",
    ipAddressHeaders:
      configuredIpAddressHeaders.length > 0 ? configuredIpAddressHeaders : ["x-forwarded-for"],
    trustedProxies,
  };
}
