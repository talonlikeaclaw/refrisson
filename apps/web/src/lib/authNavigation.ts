const ALLOWED_PATHS: Record<string, true> = {
  "/": true,
  "/notes": true,
  "/memory": true,
  "/proposals": true,
  "/settings": true,
  "/settings/privacy": true,
  "/review": true,
};

export function safeReturnTo(value: string | null | undefined): string {
  if (!value || value.includes("\\") || value.startsWith("//")) return "/";
  try {
    const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
    const url = new URL(value, origin);
    if (url.origin !== origin) return "/";
    if (ALLOWED_PATHS[url.pathname] !== true) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

export function signInPath(returnTo: string): string {
  const safe = safeReturnTo(returnTo);
  const params = new URLSearchParams({ returnTo: safe });
  return `/sign-in?${params.toString()}`;
}

export function currentReturnTo(): string {
  if (typeof window === "undefined") return "/";
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}
