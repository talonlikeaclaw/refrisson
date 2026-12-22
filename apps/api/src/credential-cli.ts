import { parseArgs } from "node:util";
import { loadCredentialConfig, loadDataConfig } from "./config.js";
import { rotateProviderCredentials } from "./credentials.js";
import { type OpenedDatabase, openAppDatabase } from "./db/index.js";

function printUsage(): void {
  console.log(
    [
      "Usage: pnpm --filter @refrisson/api credential:rotate",
      "",
      "Re-encrypt all stored provider credentials with CREDENTIAL_MASTER_KEY and CREDENTIAL_KEY_VERSION.",
      "Set CREDENTIAL_PREVIOUS_MASTER_KEYS to the old key versions until every credential is rotated.",
    ].join("\n"),
  );
}

function runRotation(): void {
  let database: OpenedDatabase | undefined;
  try {
    const data = loadDataConfig();
    const config = loadCredentialConfig();
    database = openAppDatabase({ databasePath: data.databasePath });
    const result = rotateProviderCredentials({ db: database.db, config });
    console.log(`Rotated ${result.rotated} credential(s) to key version ${config.keyVersion}.`);
    console.log(`Unchanged ${result.unchanged} credential(s) already at the current key version.`);
    console.log(`Database: ${data.databasePath}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`Credential rotation failed: ${message}`);
    process.exitCode = 1;
  } finally {
    database?.close();
  }
}

const args = process.argv.slice(2);
if (args[0] === "--") args.shift();
const { values } = parseArgs({
  args,
  options: {
    help: { type: "boolean", short: "h" },
  },
  allowPositionals: false,
});

if (values.help) {
  printUsage();
} else {
  runRotation();
}
