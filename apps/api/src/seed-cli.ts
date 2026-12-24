import { parseArgs } from "node:util";
import { loadAuthConfig, loadDataConfig } from "./config.js";
import { openAppDatabase } from "./db/index.js";
import { assertDemoSeedAllowed, seedDemoData } from "./seed.js";

function printUsage(): void {
  console.log(
    [
      "Usage: pnpm seed",
      "",
      "Create or reset the local demo account and sample data in the configured data directory.",
      "Set ENABLE_DEMO=true when running with NODE_ENV=production.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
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
    return;
  }

  try {
    assertDemoSeedAllowed(process.env);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`Demo seed failed: ${message}`);
    process.exitCode = 1;
    return;
  }

  const data = loadDataConfig();
  const auth = loadAuthConfig();
  const database = openAppDatabase({ databasePath: data.databasePath });
  try {
    const result = await seedDemoData({
      db: database.db,
      vaultRoot: data.vaultRoot,
      secret: auth.secret,
    });
    console.log(`Demo data seeded for ${result.email}`);
    console.log(`Name: ${result.name}`);
    console.log(`Recovery code: ${result.recoveryCode}`);
    console.log(
      `Seeded: ${result.conversations} conversations, ${result.memories} memories, ${result.notes} notes, ${result.inboxItems} inbox item`,
    );
    console.log(`Database: ${data.databasePath}`);
    console.log(`Sign in: ${auth.baseURL}/sign-in`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`Demo seed failed: ${message}`);
    process.exitCode = 1;
  } finally {
    database.close();
  }
}

await main();
