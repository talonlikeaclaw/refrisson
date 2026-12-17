import { parseArgs } from "node:util";
import { loadAuthConfig, loadDataConfig } from "./config.js";
import { openAppDatabase } from "./db/index.js";
import { createInvite } from "./invites.js";
import { ensureVaultRoot } from "./vault.js";

function printUsage(): void {
  console.log(
    [
      "Usage: pnpm --filter @refrisson/api invite:create -- --email <address> [--name <name>] [--expires-days <days>]",
      "",
      "Run this command in the same checkout or worktree as the app. Use the same DATA_DIR, APP_ORIGIN, and BETTER_AUTH_SECRET as the app.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === "--") args.shift();
  const { values } = parseArgs({
    args,
    options: {
      email: { type: "string", short: "e" },
      name: { type: "string", short: "n" },
      "expires-days": { type: "string", default: "7" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: false,
  });

  if (values.help || !values.email) {
    printUsage();
    process.exitCode = values.help ? 0 : 1;
    return;
  }

  const expiresDays = Number(values["expires-days"]);
  if (!Number.isFinite(expiresDays) || expiresDays <= 0) {
    throw new Error("--expires-days must be a positive number");
  }

  const data = loadDataConfig();
  const authConfig = loadAuthConfig();
  const database = openAppDatabase({ databasePath: data.databasePath });
  try {
    await ensureVaultRoot(data.vaultRoot);
    const invite = await createInvite(database.db, authConfig.secret, {
      email: values.email,
      name: values.name,
      expiresInSeconds: Math.round(expiresDays * 24 * 60 * 60),
    });
    const inviteUrl = `${authConfig.baseURL}/onboarding?invite=${encodeURIComponent(invite.token)}`;
    console.log(`Invite created for ${values.email.trim().toLowerCase()}`);
    console.log(`Expires: ${invite.expiresAt.toISOString()}`);
    console.log(`Database: ${data.databasePath}`);
    console.log(`Invite URL: ${inviteUrl}`);
  } finally {
    database.close();
  }
}

await main();
