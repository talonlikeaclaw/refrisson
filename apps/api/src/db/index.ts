import { mkdirSync } from "node:fs";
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

export function openDatabase(databasePath: string): OpenedDatabase {
  const sqlite = new Database(databasePath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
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
  mkdirSync(path.dirname(options.databasePath), { recursive: true });
  const opened = openDatabase(options.databasePath);
  try {
    applyMigrations(opened.db, options.migrationsFolder);
  } catch (error) {
    opened.close();
    throw error;
  }
  return opened;
}
