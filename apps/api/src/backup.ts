import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, type Stats } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import Database from "better-sqlite3";
import { z } from "zod";
import type { DataConfig } from "./config.js";
import { openDatabase } from "./db/index.js";

export const BACKUP_FORMAT = "refrisson-backup-v1" as const;
export const BACKUP_MAGIC = Buffer.from("REFRISSON-BACKUP-V1\n", "utf8");

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = BACKUP_MAGIC.length + NONCE_BYTES;
const MANIFEST_FILE = "manifest.json";
const DB_FILE = "refrisson.sqlite";
const VAULTS_DIR = "vaults";
const WORKSPACES_DIR = "workspaces";
const SNAPSHOTS_DIR = "workspace-snapshots";

function workspaceSnapshotsRoot(data: DataConfig): string {
  return path.join(data.dataDir, "workspace-snapshots");
}

const BackupManifestSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  createdAt: z.string(),
});

type BackupManifest = z.infer<typeof BackupManifestSchema>;

export interface BackupOptions {
  data: DataConfig;
  key: Buffer;
  archivePath: string;
  now?: Date;
}

export interface BackupResult {
  archivePath: string;
  databasePath: string;
  vaultRoot: string;
  workspaceRoot: string;
  files: number;
  directories: number;
}

export interface RestoreOptions {
  data: DataConfig;
  key: Buffer;
  archivePath: string;
  force?: boolean;
}

export interface RestoreResult {
  databasePath: string;
  vaultRoot: string;
  workspaceRoot: string;
  files: number;
  directories: number;
  forced: boolean;
}

interface TreeCounts {
  files: number;
  directories: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function assertBackupKey(key: Buffer): void {
  if (key.length !== KEY_BYTES) {
    throw new Error("Backup key must be 32 bytes");
  }
}

export function loadBackupKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const value = env.BACKUP_KEY?.trim();
  if (!value) {
    throw new Error("BACKUP_KEY is required");
  }
  const key = Buffer.from(value, "base64");
  const canonical = key.toString("base64");
  if (key.length !== KEY_BYTES || (value !== canonical && value !== canonical.replace(/=+$/, ""))) {
    throw new Error("BACKUP_KEY must be base64 for 32 bytes");
  }
  return key;
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}

async function assertRegularFile(target: string, label: string): Promise<void> {
  let stat: Stats;
  try {
    stat = await lstat(target);
  } catch (error) {
    if (isNotFound(error)) throw new Error(`${label} not found: ${target}`);
    throw error;
  }
  if (stat.isSymbolicLink()) throw new Error(`${label} must not be a symlink`);
  if (!stat.isFile()) throw new Error(`${label} must be a regular file`);
}

async function assertDirectory(target: string, label: string): Promise<void> {
  let stat: Stats;
  try {
    stat = await lstat(target);
  } catch (error) {
    if (isNotFound(error)) throw new Error(`${label} not found: ${target}`);
    throw error;
  }
  if (stat.isSymbolicLink()) throw new Error(`${label} must not be a symlink`);
  if (!stat.isDirectory()) throw new Error(`${label} must be a directory`);
}

async function inspectSecureTree(root: string): Promise<TreeCounts> {
  const counts: TreeCounts = { files: 0, directories: 1 };
  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      const stat = await lstat(entryPath);
      if (stat.isSymbolicLink()) {
        throw new Error(`Data contains a symlink: ${entry.name}`);
      }
      if (stat.isDirectory()) {
        counts.directories += 1;
        await walk(entryPath);
      } else if (stat.isFile()) {
        counts.files += 1;
      } else {
        throw new Error(`Data contains an unsupported file type: ${entry.name}`);
      }
    }
  }
  await walk(root);
  return counts;
}

async function copySecureTree(sourceRoot: string, destinationRoot: string): Promise<TreeCounts> {
  await assertDirectory(sourceRoot, "Vault root");
  await mkdir(destinationRoot, { mode: 0o700 });
  await chmod(destinationRoot, 0o700);
  const counts: TreeCounts = { files: 0, directories: 1 };

  async function copyDirectory(source: string, destination: string): Promise<void> {
    const entries = await readdir(source, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const sourcePath = path.join(source, entry.name);
      const destinationPath = path.join(destination, entry.name);
      const stat = await lstat(sourcePath);
      if (stat.isSymbolicLink()) {
        throw new Error(`Data contains a symlink: ${entry.name}`);
      }
      if (stat.isDirectory()) {
        await mkdir(destinationPath, { mode: 0o700 });
        await chmod(destinationPath, 0o700);
        counts.directories += 1;
        await copyDirectory(sourcePath, destinationPath);
      } else if (stat.isFile()) {
        await copyFile(sourcePath, destinationPath);
        await chmod(destinationPath, 0o600);
        counts.files += 1;
      } else {
        throw new Error(`Data contains an unsupported file type: ${entry.name}`);
      }
    }
  }

  await copyDirectory(sourceRoot, destinationRoot);
  return counts;
}

function spawnTar(args: string[]) {
  const child = spawn("tar", args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  let failure: Error | undefined;
  const { promise: done, resolve } = Promise.withResolvers<void>();
  child.once("error", (error) => {
    failure = error;
    resolve();
  });
  child.once("close", (code) => {
    if (code !== 0 && !failure) {
      failure = new Error(`tar failed: ${stderr.trim() || `exit ${code}`}`);
    }
    resolve();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
    if (stderr.length > 4096) stderr = stderr.slice(-4096);
  });
  return { child, done, failure: () => failure };
}

/** Encrypted gzip tar archive writer. Exported for tests. */
export async function writeBackupArchive(
  stagingDir: string,
  archivePath: string,
  key: Buffer,
): Promise<void> {
  assertBackupKey(key);
  await mkdir(path.dirname(archivePath), { recursive: true });
  const tempArchive = `${archivePath}.${randomUUID()}.tmp`;
  const header = Buffer.alloc(HEADER_BYTES);
  BACKUP_MAGIC.copy(header, 0);
  const nonce = randomBytes(NONCE_BYTES);
  nonce.copy(header, BACKUP_MAGIC.length);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(header);
  const encrypt = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        callback(null, cipher.update(chunk));
      } catch (error) {
        callback(error instanceof Error ? error : new Error(errorMessage(error)));
      }
    },
    flush(callback) {
      try {
        const final = cipher.final();
        if (final.length > 0) this.push(final);
        this.push(cipher.getAuthTag());
        callback();
      } catch (error) {
        callback(error instanceof Error ? error : new Error(errorMessage(error)));
      }
    },
  });

  const tar = spawnTar(["-cf", "-", "-C", stagingDir, "."]);
  const output = createWriteStream(tempArchive, { mode: 0o600, flags: "wx" });
  output.write(header);
  try {
    await pipeline(tar.child.stdout, createGzip(), encrypt, output);
    await tar.done;
    const tarFailure = tar.failure();
    if (tarFailure) throw tarFailure;
    await chmod(tempArchive, 0o600);
    if (existsSync(archivePath)) {
      throw new Error(`Backup archive already exists: ${archivePath}`);
    }
    await rename(tempArchive, archivePath);
  } catch (error) {
    tar.child.kill();
    await tar.done;
    await rm(tempArchive, { force: true }).catch(() => {});
    throw error;
  }
}

async function decryptArchiveToDirectory(
  archivePath: string,
  key: Buffer,
  destination: string,
): Promise<void> {
  await assertRegularFile(archivePath, "Backup archive");
  const archiveStat = await lstat(archivePath);
  const fileSize = archiveStat.size;
  if (fileSize < HEADER_BYTES + TAG_BYTES + 1) {
    throw new Error("Backup archive is truncated");
  }

  const header = Buffer.alloc(HEADER_BYTES);
  const tag = Buffer.alloc(TAG_BYTES);
  const handle = await open(archivePath, "r");
  try {
    const headerRead = await handle.read(header, 0, HEADER_BYTES, 0);
    if (
      headerRead.bytesRead !== HEADER_BYTES ||
      !header.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)
    ) {
      throw new Error("Backup archive has an invalid header");
    }
    const tagRead = await handle.read(tag, 0, TAG_BYTES, fileSize - TAG_BYTES);
    if (tagRead.bytesRead !== TAG_BYTES) {
      throw new Error("Backup archive is truncated");
    }
  } finally {
    await handle.close();
  }

  const nonce = header.subarray(BACKUP_MAGIC.length, HEADER_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  const decrypt = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        callback(null, decipher.update(chunk));
      } catch (error) {
        callback(error instanceof Error ? error : new Error(errorMessage(error)));
      }
    },
    flush(callback) {
      try {
        const final = decipher.final();
        if (final.length > 0) this.push(final);
        callback();
      } catch {
        callback(
          new Error(
            "Backup archive could not be decrypted; check BACKUP_KEY and archive integrity",
          ),
        );
      }
    },
  });

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "refrisson-archive-"));
  await chmod(tempDir, 0o700);
  const tarPath = path.join(tempDir, "archive.tar");
  try {
    const source = createReadStream(archivePath, {
      start: HEADER_BYTES,
      end: fileSize - TAG_BYTES - 1,
    });
    try {
      await pipeline(source, decrypt, createGunzip(), createWriteStream(tarPath, { mode: 0o600 }));
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error ? ` [${String(error.code)}]` : "";
      throw new Error(
        `Backup archive could not be decrypted or is corrupt: ${errorMessage(error)}${code}`,
      );
    }
    const tar = spawnTar([
      "--no-same-owner",
      "--no-same-permissions",
      "-xf",
      tarPath,
      "-C",
      destination,
    ]);
    await tar.done;
    const tarFailure = tar.failure();
    if (tarFailure) {
      throw new Error(`Could not extract backup archive: ${tarFailure.message}`);
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function checkBackupDatabase(databasePath: string): void {
  const database = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const integrity = database.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") {
      throw new Error("Backup database failed integrity check");
    }
    const table = database
      .prepare("select name from sqlite_master where type = 'table' and name = 'users'")
      .get();
    if (!table) {
      throw new Error("Backup database is not a Refrisson database");
    }
  } finally {
    database.close();
  }
}

async function validateBackupDirectory(stagingDir: string): Promise<TreeCounts> {
  const manifestPath = path.join(stagingDir, MANIFEST_FILE);
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    throw new Error("Backup manifest is missing or invalid");
  }
  const manifest = BackupManifestSchema.safeParse(rawManifest);
  if (!manifest.success) {
    throw new Error("Backup manifest has an unsupported format");
  }

  const required = [MANIFEST_FILE, DB_FILE, VAULTS_DIR].sort();
  const allowed = new Set([...required, WORKSPACES_DIR, SNAPSHOTS_DIR]);
  const entries = await readdir(stagingDir, { withFileTypes: true });
  const actual = entries.map((entry) => entry.name).sort();
  if (
    required.some((name) => !actual.includes(name)) ||
    actual.some((name) => !allowed.has(name))
  ) {
    throw new Error("Backup archive has an unexpected top-level layout");
  }

  const manifestStat = await lstat(manifestPath);
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
    throw new Error("Backup manifest must be a regular file");
  }
  const databasePath = path.join(stagingDir, DB_FILE);
  const databaseStat = await lstat(databasePath);
  if (databaseStat.isSymbolicLink() || !databaseStat.isFile()) {
    throw new Error("Backup database must be a regular file");
  }
  const vaultRoot = path.join(stagingDir, VAULTS_DIR);
  const vaultStat = await lstat(vaultRoot);
  if (vaultStat.isSymbolicLink() || !vaultStat.isDirectory()) {
    throw new Error("Backup vaults must be a directory");
  }
  const counts = await inspectSecureTree(vaultRoot);
  for (const directory of [WORKSPACES_DIR, SNAPSHOTS_DIR]) {
    const target = path.join(stagingDir, directory);
    if (!actual.includes(directory)) continue;
    const stat = await lstat(target);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Backup ${directory} must be a directory`);
    }
    const extra = await inspectSecureTree(target);
    counts.files += extra.files;
    counts.directories += extra.directories;
  }
  return counts;
}

async function installRestoredData(
  data: DataConfig,
  stagingDir: string,
  force: boolean,
): Promise<void> {
  const databasePath = path.resolve(data.databasePath);
  const vaultRoot = path.resolve(data.vaultRoot);
  const workspaceRoot = path.resolve(data.workspaceRoot);
  const workspaceSnapshots = workspaceSnapshotsRoot(data);
  const databaseFiles = [
    databasePath,
    `${databasePath}-wal`,
    `${databasePath}-shm`,
    `${databasePath}-journal`,
  ];
  let targetExists =
    (await pathExists(vaultRoot)) ||
    (await pathExists(workspaceRoot)) ||
    (await pathExists(workspaceSnapshots));
  if (!targetExists) {
    for (const file of databaseFiles) {
      if (await pathExists(file)) {
        targetExists = true;
        break;
      }
    }
  }
  if (targetExists && !force) {
    throw new Error("Restore target already contains data; use --force to replace it");
  }

  await mkdir(path.resolve(data.dataDir), { recursive: true, mode: 0o700 });
  await chmod(path.resolve(data.dataDir), 0o700);
  await mkdir(path.dirname(databasePath), { recursive: true, mode: 0o700 });
  await mkdir(path.dirname(vaultRoot), { recursive: true, mode: 0o700 });
  await mkdir(path.dirname(workspaceRoot), { recursive: true, mode: 0o700 });

  const suffix = `.restore-${randomUUID()}.tmp`;
  const tempDatabase = path.join(path.dirname(databasePath), `.refrisson${suffix}`);
  const tempVault = path.join(path.dirname(vaultRoot), `.vaults${suffix}`);
  const tempWorkspace = path.join(path.dirname(workspaceRoot), `.workspaces${suffix}`);
  const tempSnapshots = path.join(path.dirname(workspaceSnapshots), `.snapshots${suffix}`);
  async function copyOrEmpty(stagingName: string, destination: string): Promise<void> {
    const source = path.join(stagingDir, stagingName);
    if (await pathExists(source)) {
      await copySecureTree(source, destination);
    } else {
      await mkdir(destination, { mode: 0o700 });
      await chmod(destination, 0o700);
    }
  }
  try {
    await copyFile(path.join(stagingDir, DB_FILE), tempDatabase);
    await chmod(tempDatabase, 0o600);
    await copySecureTree(path.join(stagingDir, VAULTS_DIR), tempVault);
    await copyOrEmpty(WORKSPACES_DIR, tempWorkspace);
    await copyOrEmpty(SNAPSHOTS_DIR, tempSnapshots);
    if (force) {
      for (const file of databaseFiles) {
        await rm(file, { force: true });
      }
      await rm(vaultRoot, { recursive: true, force: true });
      await rm(workspaceRoot, { recursive: true, force: true });
      await rm(workspaceSnapshots, { recursive: true, force: true });
    }
    await rename(tempDatabase, databasePath);
    await rename(tempVault, vaultRoot);
    await rename(tempWorkspace, workspaceRoot);
    await rename(tempSnapshots, workspaceSnapshots);
    await chmod(databasePath, 0o600);
  } catch (error) {
    await rm(tempDatabase, { force: true }).catch(() => {});
    await rm(tempVault, { recursive: true, force: true }).catch(() => {});
    await rm(tempWorkspace, { recursive: true, force: true }).catch(() => {});
    await rm(tempSnapshots, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function createBackup(options: BackupOptions): Promise<BackupResult> {
  const { data, key } = options;
  assertBackupKey(key);
  const archivePath = path.resolve(options.archivePath);
  if (existsSync(archivePath)) {
    throw new Error(`Backup archive already exists: ${archivePath}`);
  }
  await assertRegularFile(data.databasePath, "Database");
  await assertDirectory(data.vaultRoot, "Vault root");
  await mkdir(path.dirname(archivePath), { recursive: true });

  const stagingDir = await mkdtemp(path.join(os.tmpdir(), "refrisson-backup-"));
  await chmod(stagingDir, 0o700);
  try {
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      createdAt: (options.now ?? new Date()).toISOString(),
    };
    const manifestPath = path.join(stagingDir, MANIFEST_FILE);
    await writeFile(manifestPath, `${JSON.stringify(manifest)}\n`, { mode: 0o600, flag: "wx" });
    await chmod(manifestPath, 0o600);

    const stagingDatabase = path.join(stagingDir, DB_FILE);
    const opened = openDatabase(data.databasePath);
    try {
      await opened.sqlite.backup(stagingDatabase);
    } finally {
      opened.close();
    }
    await chmod(stagingDatabase, 0o600);

    const counts = await copySecureTree(data.vaultRoot, path.join(stagingDir, VAULTS_DIR));
    for (const [source, directory] of [
      [data.workspaceRoot, WORKSPACES_DIR],
      [workspaceSnapshotsRoot(data), SNAPSHOTS_DIR],
    ] as const) {
      const destination = path.join(stagingDir, directory);
      if (await pathExists(source)) {
        const extra = await copySecureTree(source, destination);
        counts.files += extra.files;
        counts.directories += extra.directories;
      } else {
        await mkdir(destination, { mode: 0o700 });
        await chmod(destination, 0o700);
        counts.directories += 1;
      }
    }
    await writeBackupArchive(stagingDir, archivePath, key);
    return {
      archivePath,
      databasePath: data.databasePath,
      vaultRoot: data.vaultRoot,
      workspaceRoot: data.workspaceRoot,
      files: counts.files,
      directories: counts.directories,
    };
  } finally {
    await rm(stagingDir, { recursive: true, force: true });
  }
}

export async function restoreBackup(options: RestoreOptions): Promise<RestoreResult> {
  const { data, key } = options;
  assertBackupKey(key);
  const archivePath = path.resolve(options.archivePath);
  const stagingDir = await mkdtemp(path.join(os.tmpdir(), "refrisson-restore-"));
  await chmod(stagingDir, 0o700);
  try {
    await decryptArchiveToDirectory(archivePath, key, stagingDir);
    const counts = await validateBackupDirectory(stagingDir);
    checkBackupDatabase(path.join(stagingDir, DB_FILE));
    await installRestoredData(data, stagingDir, Boolean(options.force));
    return {
      databasePath: data.databasePath,
      vaultRoot: data.vaultRoot,
      workspaceRoot: data.workspaceRoot,
      files: counts.files,
      directories: counts.directories,
      forced: Boolean(options.force),
    };
  } finally {
    await rm(stagingDir, { recursive: true, force: true });
  }
}
