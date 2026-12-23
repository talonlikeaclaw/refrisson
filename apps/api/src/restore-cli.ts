import { parseArgs } from "node:util";
import { loadBackupKey, restoreBackup } from "./backup.js";
import { loadDataConfig } from "./config.js";

function printUsage(): void {
  console.log(
    [
      "Usage: pnpm restore -- <archive> [--force]",
      "",
      "Decrypt and restore a backup archive into the configured database and vault paths.",
      "The target must be empty unless --force is set. Stop the app before you restore.",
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
      force: { type: "boolean" },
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
  const result = await restoreBackup({ data, key, archivePath, force: Boolean(values.force) });
  console.log(`Restore complete: ${result.databasePath}`);
  console.log(
    `Vault: ${result.vaultRoot} (${result.files} file(s), ${result.directories} directory(ies))`,
  );
  if (result.forced) console.log("Replaced existing data with --force.");
}

await main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(`Restore failed: ${message}`);
  process.exitCode = 1;
});
