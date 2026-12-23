import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const STARTING_FILES = ["AGENTS.md", "USER.md", "MEMORY.md"] as const;
const STARTING_DIRECTORIES = ["memory", "notes", "skills"] as const;

function assertAccountId(userId: string): void {
  if (!ACCOUNT_ID_PATTERN.test(userId)) {
    throw new Error("Invalid account ID");
  }
}

function resolveWithinRoot(root: string, relativePath: string): string {
  if (relativePath.length === 0 || relativePath.includes("\0")) {
    throw new Error("Invalid path");
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error("Path must be relative");
  }

  const normalized = path.normalize(relativePath);
  if (normalized === "." || normalized === ".." || normalized.startsWith(`..${path.sep}`)) {
    throw new Error("Path escapes the vault");
  }

  const target = path.resolve(root, normalized);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    throw new Error("Path escapes the vault");
  }
  return target;
}

async function ensureRealRoot(root: string): Promise<string> {
  return realpath(root);
}

async function ensureDirectoryComponent(parent: string, name: string): Promise<string> {
  const target = path.join(parent, name);
  try {
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) throw new Error("Vault path contains a symlink");
    if (!stat.isDirectory()) throw new Error("Vault path component is not a directory");
  } catch (error) {
    if (!isNotFound(error)) throw error;
    await mkdir(target, { mode: 0o700 });
  }
  await chmod(target, 0o700);
  return target;
}

async function ensureEmptyFile(parent: string, name: string): Promise<void> {
  const target = path.join(parent, name);
  try {
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) throw new Error("Vault file is a symlink");
    if (!stat.isFile()) throw new Error("Vault path is not a file");
  } catch (error) {
    if (!isNotFound(error)) throw error;
    await writeFile(target, "", { flag: "wx", mode: 0o600 });
  }
}

export async function ensureVaultRoot(vaultRoot: string): Promise<string> {
  await mkdir(vaultRoot, { recursive: true, mode: 0o700 });
  await chmod(vaultRoot, 0o700);
  return ensureRealRoot(vaultRoot);
}

export function accountVaultPath(vaultRoot: string, userId: string): string {
  assertAccountId(userId);
  const root = path.resolve(vaultRoot);
  const target = path.resolve(root, userId);
  if (target === root || !target.startsWith(`${root}${path.sep}`)) {
    throw new Error("Invalid account vault path");
  }
  return target;
}

export async function ensureAccountVault(vaultRoot: string, userId: string): Promise<string> {
  const root = await ensureVaultRoot(vaultRoot);
  assertAccountId(userId);
  const vault = await ensureDirectoryComponent(root, userId);
  for (const directory of STARTING_DIRECTORIES) {
    await ensureDirectoryComponent(vault, directory);
  }
  for (const file of STARTING_FILES) {
    await ensureEmptyFile(vault, file);
  }
  return vault;
}

export async function removeAccountVault(vaultRoot: string, userId: string): Promise<void> {
  const target = accountVaultPath(vaultRoot, userId);
  try {
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) throw new Error("Account vault is a symlink");
    if (!stat.isDirectory()) throw new Error("Account vault is not a directory");
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  await rm(target, { recursive: true, force: true });
}

export async function atomicWriteFile(
  root: string,
  relativePath: string,
  content: string | Uint8Array,
): Promise<string> {
  const realRoot = await ensureRealRoot(root);
  const target = resolveWithinRoot(realRoot, relativePath);
  const relative = path.relative(realRoot, target);
  const segments = relative.split(path.sep);
  const fileName = segments.pop();
  if (!fileName) throw new Error("Invalid path");

  let parent = realRoot;
  for (const segment of segments) {
    parent = await ensureDirectoryComponent(parent, segment);
  }

  try {
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) throw new Error("Vault file is a symlink");
    if (!stat.isFile()) throw new Error("Vault path is not a file");
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  const temp = path.join(parent, `.${fileName}.${randomUUID()}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temp, "wx", 0o600);
    await handle.writeFile(content);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temp, target);
    return target;
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

export async function writeVaultFile(
  vaultRoot: string,
  userId: string,
  relativePath: string,
  content: string | Uint8Array,
): Promise<string> {
  const vault = await ensureAccountVault(vaultRoot, userId);
  return atomicWriteFile(vault, relativePath, content);
}
