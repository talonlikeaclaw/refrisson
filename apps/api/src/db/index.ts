import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export interface OpenDatabaseOptions {
  databasePath: string;
  migrationsFolder?: string;
}

export interface OpenedDatabase {
  sqlite: Database.Database;
  db: AppDatabase;
  close: () => void;
}

const defaultMigrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../migrations",
);

export function applyMigrations(db: AppDatabase, migrationsFolder = defaultMigrationsFolder): void {
  migrate(db, { migrationsFolder });
}

function secureDatabaseFiles(databasePath: string): void {
  for (const candidate of [
    databasePath,
    `${databasePath}-wal`,
    `${databasePath}-shm`,
    `${databasePath}-journal`,
  ]) {
    if (existsSync(candidate)) chmodSync(candidate, 0o600);
  }
}

function ensurePrivateDirectory(directory: string): void {
  if (existsSync(directory)) {
    mkdirSync(directory, { recursive: true });
    return;
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
}

export function openDatabase(databasePath: string): OpenedDatabase {
  const sqlite = new Database(databasePath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  secureDatabaseFiles(databasePath);
  const db = drizzle(sqlite, { schema });

  return {
    sqlite,
    db,
    close: () => {
      if (sqlite.open) sqlite.close();
    },
  };
}

export function openAppDatabase(options: OpenDatabaseOptions): OpenedDatabase {
  ensurePrivateDirectory(path.dirname(options.databasePath));
  if (!existsSync(options.databasePath)) {
    const fd = openSync(options.databasePath, "a", 0o600);
    closeSync(fd);
  }
  const opened = openDatabase(options.databasePath);
  try {
    applyMigrations(opened.db, options.migrationsFolder);
  } catch (error) {
    opened.close();
    throw error;
  }
  return opened;
}
