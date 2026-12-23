import { parseArgs } from "node:util";
import { createBackup, loadBackupKey } from "./backup.js";
import { loadDataConfig } from "./config.js";

function printUsage(): void {
  console.log(
    [
      "Usage: pnpm backup -- <archive>",
      "",
      "Write an encrypted backup archive of the configured SQLite database and vaults.",
      "Set BACKUP_KEY to base64 for 32 bytes. Set DATA_DIR, DATABASE_PATH, and VAULT_ROOT like the app.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  while (args[0] === "--") args.shift();
  const { values, positionals } = parseArgs({
    args,
    options: {
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help || positionals.length !== 1) {
    printUsage();
    process.exitCode = values.help ? 0 : 1;
    return;
  }

  const archivePath = positionals[0];
  if (!archivePath) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  const data = loadDataConfig();
  const key = loadBackupKey();
  const result = await createBackup({ data, key, archivePath });
  console.log(`Backup created: ${result.archivePath}`);
  console.log(`Database: ${result.databasePath}`);
  console.log(
    `Vault: ${result.vaultRoot} (${result.files} file(s), ${result.directories} directory(ies))`,
  );
}

await main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(`Backup failed: ${message}`);
  process.exitCode = 1;
});
