import { isIP } from "node:net";

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeDomainName(value: string): string | null {
  let domain = value.trim().toLowerCase();
  if (domain.endsWith(".")) domain = domain.slice(0, -1);
  if (domain.length === 0 || domain.length > 253) return null;
  if (
    domain.includes("://") ||
    /[/\\?#@:\s]/.test(domain) ||
    /[^a-z0-9.-]/.test(domain) ||
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    domain.includes("..")
  ) {
    return null;
  }
  const labels = domain.split(".");
  if (labels.length === 0) return null;
  for (const label of labels) {
    if (!DOMAIN_LABEL.test(label)) return null;
  }
  if (isIP(domain) !== 0) return null;
  return domain;
}

export function normalizeDomainList(input: readonly string[]): string[] {
  const result: string[] = [];
  for (const value of input) {
    const normalized = normalizeDomainName(value);
    if (!normalized) throw new Error(`Invalid domain name: ${value}`);
    if (!result.includes(normalized)) result.push(normalized);
  }
  return result;
}

export function parseDomainEnvList(value: string | undefined): string[] {
  if (value === undefined) return [];
  const entries = value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  const normalized: string[] = [];
  for (const entry of entries) {
    const domain = normalizeDomainName(entry);
    if (!domain) throw new Error(`Invalid domain name in environment: ${entry}`);
    if (!normalized.includes(domain)) normalized.push(domain);
  }
  return normalized;
}

export function canonicalHostname(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.startsWith("www.")) host = host.slice(4);
  return host;
}

export function hostMatchesDomain(hostname: string, domain: string): boolean {
  const host = canonicalHostname(hostname);
  const target = normalizeDomainName(domain) ?? domain.trim().toLowerCase();
  if (host.length === 0 || target.length === 0) return false;
  return host === target || host.endsWith(`.${target}`);
}

export interface DomainPolicy {
  allow: string[];
  block: string[];
}

export function createDomainPolicy(
  allow: readonly string[] = [],
  block: readonly string[] = [],
): DomainPolicy {
  return {
    allow: normalizeDomainList(allow),
    block: normalizeDomainList(block),
  };
}

export function isHostAllowedByDomainPolicy(hostname: string, policy: DomainPolicy): boolean {
  if (policy.block.some((domain) => hostMatchesDomain(hostname, domain))) return false;
  if (policy.allow.length === 0) return true;
  return policy.allow.some((domain) => hostMatchesDomain(hostname, domain));
}
