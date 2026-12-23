import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  accountVaultPath,
  atomicWriteFile,
  ensureAccountVault,
  ensureVaultRoot,
  removeAccountVault,
  writeVaultFile,
} from "./vault.js";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "refrisson-vault-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe("account vaults", () => {
  it("creates the starting layout with empty files", async () => {
    const root = await createTempDir();
    const vaultRoot = path.join(root, "vaults");
    const vault = await ensureAccountVault(vaultRoot, "user-a");

    expect(vault).toBe(accountVaultPath(await ensureVaultRoot(vaultRoot), "user-a"));
    expect((await lstat(vault)).mode & 0o777).toBe(0o700);
    for (const directory of ["memory", "notes", "skills"]) {
      expect((await lstat(path.join(vault, directory))).isDirectory()).toBe(true);
    }
    for (const file of ["AGENTS.md", "USER.md", "MEMORY.md"]) {
      expect(await readFile(path.join(vault, file), "utf8")).toBe("");
      expect((await lstat(path.join(vault, file))).mode & 0o777).toBe(0o600);
    }
  });

  it("is idempotent and keeps existing content", async () => {
    const root = await createTempDir();
    const vaultRoot = path.join(root, "vaults");
    const vault = await ensureAccountVault(vaultRoot, "user-a");
    await writeFile(path.join(vault, "MEMORY.md"), "Existing memory");

    await expect(ensureAccountVault(vaultRoot, "user-a")).resolves.toBe(vault);
    expect(await readFile(path.join(vault, "MEMORY.md"), "utf8")).toBe("Existing memory");
  });

  it("rejects invalid account IDs", async () => {
    const root = await createTempDir();
    expect(() => accountVaultPath(root, "../outside")).toThrow("Invalid account ID");
    expect(() => accountVaultPath(root, "a/b")).toThrow("Invalid account ID");
    expect(() => accountVaultPath(root, "")).toThrow("Invalid account ID");
    await expect(ensureAccountVault(root, "user a")).rejects.toThrow("Invalid account ID");
  });

  it("removes one account vault and tolerates a missing vault", async () => {
    const root = await createTempDir();
    const vaultRoot = path.join(root, "vaults");
    const removed = await ensureAccountVault(vaultRoot, "user-a");
    const kept = await ensureAccountVault(vaultRoot, "user-b");
    await writeFile(path.join(removed, "MEMORY.md"), "Owner memory");
    await writeFile(path.join(kept, "MEMORY.md"), "Other memory");

    await removeAccountVault(vaultRoot, "user-a");
    await expect(lstat(removed)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(path.join(kept, "MEMORY.md"), "utf8")).toBe("Other memory");
    await expect(removeAccountVault(vaultRoot, "user-a")).resolves.toBeUndefined();
  });

  it("rejects a symlink vault path when removing a vault", async () => {
    const root = await createTempDir();
    const vaultRoot = await ensureVaultRoot(path.join(root, "vaults"));
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "keep.txt"), "keep");
    await symlink(outside, path.join(vaultRoot, "user-link"));

    await expect(removeAccountVault(vaultRoot, "user-link")).rejects.toThrow("symlink");
    expect(await readFile(path.join(outside, "keep.txt"), "utf8")).toBe("keep");
  });
});

describe("atomic vault writes", () => {
  it("creates parent directories and replaces an existing file", async () => {
    const root = await createTempDir();
    const vault = await ensureAccountVault(path.join(root, "vaults"), "user-a");

    const file = await atomicWriteFile(vault, "memory/2026-12-16.md", "first");
    expect(await readFile(file, "utf8")).toBe("first");

    await atomicWriteFile(vault, "memory/2026-12-16.md", "second");
    expect(await readFile(file, "utf8")).toBe("second");

    const entries = await readdir(path.dirname(file));
    expect(entries).toEqual(["2026-12-16.md"]);
  });

  it("writes through the account helper", async () => {
    const root = await createTempDir();
    const vault = await ensureAccountVault(path.join(root, "vaults"), "user-a");
    const file = await writeVaultFile(
      path.join(root, "vaults"),
      "user-a",
      "notes/dinner.md",
      "# Dinner",
    );
    expect(file).toBe(path.join(vault, "notes", "dinner.md"));
    expect(await readFile(file, "utf8")).toBe("# Dinner");
  });

  it("rejects absolute paths and traversal", async () => {
    const root = await createTempDir();
    const vault = await ensureAccountVault(path.join(root, "vaults"), "user-a");

    await expect(atomicWriteFile(vault, "/tmp/outside.md", "bad")).rejects.toThrow("relative");
    await expect(atomicWriteFile(vault, "../outside.md", "bad")).rejects.toThrow("escapes");
    await expect(atomicWriteFile(vault, "notes/../../outside.md", "bad")).rejects.toThrow(
      "escapes",
    );
  });

  it("rejects symlink directories that point outside the vault", async () => {
    const root = await createTempDir();
    const vault = await ensureAccountVault(path.join(root, "vaults"), "user-a");
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await symlink(outside, path.join(vault, "linked"));

    await expect(atomicWriteFile(vault, "linked/escape.md", "bad")).rejects.toThrow("symlink");
    expect(await readdir(outside)).toEqual([]);
  });

  it("rejects a symlink target and leaves the outside file unchanged", async () => {
    const root = await createTempDir();
    const vault = await ensureAccountVault(path.join(root, "vaults"), "user-a");
    const outsideFile = path.join(root, "outside.md");
    await writeFile(outsideFile, "outside");
    await symlink(outsideFile, path.join(vault, "notes", "target.md"));

    await expect(atomicWriteFile(vault, "notes/target.md", "changed")).rejects.toThrow("symlink");
    expect(await readFile(outsideFile, "utf8")).toBe("outside");
  });

  it("rejects a file used as a directory component", async () => {
    const root = await createTempDir();
    const vault = await ensureAccountVault(path.join(root, "vaults"), "user-a");
    await writeFile(path.join(vault, "notes-file"), "file");

    await expect(atomicWriteFile(vault, "notes-file/child.md", "bad")).rejects.toThrow(
      "not a directory",
    );
  });
});
