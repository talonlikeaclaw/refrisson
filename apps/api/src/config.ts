import path from "node:path";

export interface DataConfig {
  dataDir: string;
  databasePath: string;
  vaultRoot: string;
}

export interface AuthConfig {
  baseURL: string;
  origin: string;
  rpID: string;
  rpName: string;
  secret: string;
  trustedOrigins: string[];
  useSecureCookies: boolean;
  trustedProxyHeaders: boolean;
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

  return { dataDir, databasePath, vaultRoot };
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
  if (originURL.hostname !== rpID && !originURL.hostname.endsWith(`.${rpID}`)) {
    throw new Error("PASSKEY_RP_ID must match APP_ORIGIN host or a parent domain");
  }

  return {
    baseURL,
    origin,
    rpID,
    rpName: env.APP_NAME?.trim() || "Refrisson",
    secret,
    trustedOrigins,
    useSecureCookies: originURL.protocol === "https:",
    trustedProxyHeaders: env.AUTH_TRUSTED_PROXY_HEADERS === "true",
  };
}
