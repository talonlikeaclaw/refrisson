import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  BACKUP_FORMAT,
  BACKUP_MAGIC,
  createBackup,
  loadBackupKey,
  restoreBackup,
  writeBackupArchive,
} from "./backup.js";
import type { DataConfig } from "./config.js";
import { openAppDatabase } from "./db/index.js";
import { users } from "./db/schema.js";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "refrisson-backup-test-"));
  tempDirs.push(directory);
  return directory;
}

function dataConfig(dataDir: string): DataConfig {
  return {
    dataDir,
    databasePath: path.join(dataDir, "refrisson.sqlite"),
    vaultRoot: path.join(dataDir, "vaults"),
    workspaceRoot: path.join(dataDir, "workspaces"),
    workspaceRequireMountMarker: false,
  };
}

const key = Buffer.alloc(32, 7);

function userId(index: number): string {
  return `user-${index}`;
}

async function seedSource(config: DataConfig, index: number, marker: string): Promise<void> {
  const opened = openAppDatabase({ databasePath: config.databasePath });
  const now = new Date("2026-12-23T12:00:00.000Z");
  try {
    await opened.db.insert(users).values({
      id: userId(index),
      name: `Backup user ${index}`,
      email: `${userId(index)}@example.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
  } finally {
    opened.close();
  }
  const vault = path.join(config.vaultRoot, userId(index), "notes");
  await mkdir(vault, { recursive: true, mode: 0o700 });
  await writeFile(path.join(vault, "marker.md"), marker, { mode: 0o600 });
}

async function readUsers(databasePath: string): Promise<Array<{ id: string; name: string }>> {
  const database = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    return database.prepare("select id, name from users order by id").all() as Array<{
      id: string;
      name: string;
    }>;
  } finally {
    database.close();
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.map((directory) => rm(directory, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe("backup and restore", () => {
  it("backs up live WAL data and restores database and vaults with private permissions", async () => {
    const sourceRoot = await createTempDir();
    const targetRoot = await createTempDir();
    const archiveDir = await createTempDir();
    const source = dataConfig(sourceRoot);
    const target = dataConfig(targetRoot);
    const archivePath = path.join(archiveDir, "backup.rbk");
    const marker = "backup vault marker\n";

    const opened = openAppDatabase({ databasePath: source.databasePath });
    const now = new Date("2026-12-23T12:00:00.000Z");
    try {
      await opened.db.insert(users).values({
        id: userId(1),
        name: "Live WAL user",
        email: "live-wal@example.test",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      const vault = path.join(source.vaultRoot, userId(1), "notes");
      await mkdir(vault, { recursive: true, mode: 0o700 });
      await writeFile(path.join(vault, "marker.md"), marker, { mode: 0o600 });

      const result = await createBackup({ data: source, key, archivePath });
      expect(result.archivePath).toBe(archivePath);
      expect(result.files).toBe(1);
    } finally {
      opened.close();
    }

    const archive = await readFile(archivePath);
    expect(archive.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)).toBe(true);
    expect(archive.includes(Buffer.from(marker))).toBe(false);
    expect(archive.includes(Buffer.from("live-wal@example.test"))).toBe(false);
    expect((await stat(archivePath)).mode & 0o777).toBe(0o600);

    const restored = await restoreBackup({ data: target, key, archivePath });
    expect(restored.files).toBe(1);
    expect(restored.forced).toBe(false);
    expect(await readUsers(target.databasePath)).toEqual([
      { id: userId(1), name: "Live WAL user" },
    ]);
    expect(
      await readFile(path.join(target.vaultRoot, userId(1), "notes", "marker.md"), "utf8"),
    ).toBe(marker);
    expect((await stat(target.databasePath)).mode & 0o777).toBe(0o600);
    expect((await stat(target.vaultRoot)).mode & 0o777).toBe(0o700);
    expect((await stat(path.join(target.vaultRoot, userId(1)))).mode & 0o777).toBe(0o700);
    expect(
      (await stat(path.join(target.vaultRoot, userId(1), "notes", "marker.md"))).mode & 0o777,
    ).toBe(0o600);
  });

  it("rejects wrong keys, tampered archives, and truncated archives before touching the target", async () => {
    const sourceRoot = await createTempDir();
    const archiveDir = await createTempDir();
    const source = dataConfig(sourceRoot);
    const archivePath = path.join(archiveDir, "backup.rbk");
    await seedSource(source, 1, "marker\n");
    await createBackup({ data: source, key, archivePath });
    const raw = await readFile(archivePath);

    const wrongRoot = await createTempDir();
    const wrongData = dataConfig(wrongRoot);
    await expect(
      restoreBackup({ data: wrongData, key: randomBytes(32), archivePath }),
    ).rejects.toThrow(/decrypted|corrupt/);
    expect(existsSync(wrongData.databasePath)).toBe(false);
    expect(existsSync(wrongData.vaultRoot)).toBe(false);

    const tamperedPath = path.join(archiveDir, "tampered.rbk");
    const tampered = Buffer.from(raw);
    const tamperOffset = BACKUP_MAGIC.length + 12 + 4;
    tampered[tamperOffset] = (tampered[tamperOffset] ?? 0) ^ 0xff;
    await writeFile(tamperedPath, tampered);
    const tamperRoot = await createTempDir();
    const tamperData = dataConfig(tamperRoot);
    await expect(
      restoreBackup({ data: tamperData, key, archivePath: tamperedPath }),
    ).rejects.toThrow(/decrypted|corrupt/);
    expect(existsSync(tamperData.databasePath)).toBe(false);

    const truncatedPath = path.join(archiveDir, "truncated.rbk");
    await writeFile(truncatedPath, raw.subarray(0, 10));
    const truncatedRoot = await createTempDir();
    const truncatedData = dataConfig(truncatedRoot);
    await expect(
      restoreBackup({ data: truncatedData, key, archivePath: truncatedPath }),
    ).rejects.toThrow(/truncated/);
    expect(existsSync(truncatedData.databasePath)).toBe(false);
  });

  it("refuses an existing target without force and replaces data with force", async () => {
    const sourceRoot = await createTempDir();
    const targetRoot = await createTempDir();
    const archiveDir = await createTempDir();
    const source = dataConfig(sourceRoot);
    const target = dataConfig(targetRoot);
    const archivePath = path.join(archiveDir, "backup.rbk");
    await seedSource(source, 1, "source marker\n");
    await createBackup({ data: source, key, archivePath });

    await seedSource(target, 2, "existing marker\n");
    await expect(restoreBackup({ data: target, key, archivePath })).rejects.toThrow(
      /already contains data/,
    );
    expect(await readUsers(target.databasePath)).toEqual([
      { id: userId(2), name: "Backup user 2" },
    ]);

    await writeFile(`${target.databasePath}-wal`, "stale wal", { mode: 0o600 });
    await writeFile(`${target.databasePath}-shm`, "stale shm", { mode: 0o600 });
    const restored = await restoreBackup({ data: target, key, archivePath, force: true });
    expect(restored.forced).toBe(true);
    expect(existsSync(`${target.databasePath}-wal`)).toBe(false);
    expect(existsSync(`${target.databasePath}-shm`)).toBe(false);
    expect(existsSync(path.join(target.vaultRoot, userId(2)))).toBe(false);
    expect(
      await readFile(path.join(target.vaultRoot, userId(1), "notes", "marker.md"), "utf8"),
    ).toBe("source marker\n");
    expect(await readUsers(target.databasePath)).toEqual([
      { id: userId(1), name: "Backup user 1" },
    ]);
  });

  it("validates the manifest, top-level layout, and symlinks in the archive", async () => {
    const sourceRoot = await createTempDir();
    const archiveDir = await createTempDir();
    const source = dataConfig(sourceRoot);
    await seedSource(source, 1, "marker\n");

    async function makeStaging(manifest: string, options?: { extra?: boolean; symlink?: boolean }) {
      const staging = await createTempDir();
      await writeFile(path.join(staging, "manifest.json"), manifest, { mode: 0o600 });
      await writeFile(path.join(staging, "refrisson.sqlite"), "", { mode: 0o600 });
      await mkdir(path.join(staging, "vaults"), { mode: 0o700 });
      if (options?.extra) {
        await writeFile(path.join(staging, "extra.txt"), "unexpected", { mode: 0o600 });
      }
      if (options?.symlink) {
        await symlink("target", path.join(staging, "vaults", "link"));
      }
      return staging;
    }

    const invalidManifestStaging = await makeStaging(
      `${JSON.stringify({ format: "wrong", createdAt: new Date().toISOString() })}\n`,
    );
    const invalidManifestArchive = path.join(archiveDir, "invalid-manifest.rbk");
    await writeBackupArchive(invalidManifestStaging, invalidManifestArchive, key);
    const targetRoot = await createTempDir();
    const target = dataConfig(targetRoot);
    await expect(
      restoreBackup({ data: target, key, archivePath: invalidManifestArchive }),
    ).rejects.toThrow(/manifest/);

    const extraStaging = await makeStaging(
      `${JSON.stringify({ format: BACKUP_FORMAT, createdAt: new Date().toISOString() })}\n`,
      { extra: true },
    );
    const extraArchive = path.join(archiveDir, "extra.rbk");
    await writeBackupArchive(extraStaging, extraArchive, key);
    await expect(restoreBackup({ data: target, key, archivePath: extraArchive })).rejects.toThrow(
      /layout/,
    );

    const symlinkStaging = await makeStaging(
      `${JSON.stringify({ format: BACKUP_FORMAT, createdAt: new Date().toISOString() })}\n`,
      { symlink: true },
    );
    const symlinkArchive = path.join(archiveDir, "symlink.rbk");
    await writeBackupArchive(symlinkStaging, symlinkArchive, key);
    await expect(restoreBackup({ data: target, key, archivePath: symlinkArchive })).rejects.toThrow(
      /symlink/,
    );
    expect(existsSync(target.databasePath)).toBe(false);
  });

  it("rejects invalid keys, missing sources, existing archives, and vault symlinks", async () => {
    expect(() => loadBackupKey({})).toThrow();
    expect(() => loadBackupKey({ BACKUP_KEY: "not base64" })).toThrow(/32 bytes/);
    expect(() => loadBackupKey({ BACKUP_KEY: Buffer.alloc(16).toString("base64") })).toThrow(
      /32 bytes/,
    );
    expect(loadBackupKey({ BACKUP_KEY: key.toString("base64") })).toEqual(key);

    const sourceRoot = await createTempDir();
    const archiveDir = await createTempDir();
    const source = dataConfig(sourceRoot);
    const archivePath = path.join(archiveDir, "backup.rbk");
    await expect(createBackup({ data: source, key, archivePath })).rejects.toThrow(
      /Database not found/,
    );

    await seedSource(source, 1, "marker\n");
    await expect(
      createBackup({ data: source, key: Buffer.alloc(16), archivePath }),
    ).rejects.toThrow(/32 bytes/);
    await createBackup({ data: source, key, archivePath });
    await expect(createBackup({ data: source, key, archivePath })).rejects.toThrow(
      /already exists/,
    );

    const symlinkSourceRoot = await createTempDir();
    const symlinkSource = dataConfig(symlinkSourceRoot);
    await seedSource(symlinkSource, 2, "marker\n");
    await symlink("missing", path.join(symlinkSource.vaultRoot, "link"));
    await expect(
      createBackup({
        data: symlinkSource,
        key,
        archivePath: path.join(archiveDir, "symlink.rbk"),
      }),
    ).rejects.toThrow(/symlink/);
  });
});
