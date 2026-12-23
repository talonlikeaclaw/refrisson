import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function mainRepositoryRoot() {
  try {
    const commonDir = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return path.dirname(path.resolve(root, commonDir));
  } catch {
    return root;
  }
}

const mainRoot = mainRepositoryRoot();
const profilePath = path.join(mainRoot, ".env.dev");
const dataDir = path.join(mainRoot, "data", "dev");

if (!existsSync(profilePath)) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  const tempProfilePath = `${profilePath}.${process.pid}.tmp`;
  writeFileSync(
    tempProfilePath,
    [
      "# Shared local development profile for all Refrisson worktrees.",
      "# Generated once. Keep this file out of version control.",
      `DATA_DIR=${dataDir}`,
      "APP_ORIGIN=http://localhost:5173",
      `BETTER_AUTH_SECRET=${randomBytes(32).toString("base64")}`,
      `CREDENTIAL_MASTER_KEY=${randomBytes(32).toString("base64")}`,
      "",
    ].join("\n"),
    { mode: 0o600, flag: "wx" },
  );
  try {
    linkSync(tempProfilePath, profilePath);
  } catch (error) {
    if (!existsSync(profilePath)) throw error;
  } finally {
    rmSync(tempProfilePath, { force: true });
  }
}
chmodSync(profilePath, 0o600);

const profile = parseEnv(readFileSync(profilePath, "utf8"));
for (const [key, value] of Object.entries(profile)) {
  if (process.env[key] === undefined) process.env[key] = value;
}
// Vite proxies /api to this port and expects this origin. Ignore stale shell overrides.
process.env.PORT = "3000";
process.env.APP_ORIGIN = "http://localhost:5173";
delete process.env.AUTH_TRUSTED_ORIGINS;
if (!process.env.DATA_DIR) process.env.DATA_DIR = dataDir;
const resolvedDataDir = path.resolve(process.env.DATA_DIR);
mkdirSync(resolvedDataDir, { recursive: true, mode: 0o700 });
chmodSync(resolvedDataDir, 0o700);

console.log(`Refrisson dev profile: ${profilePath}`);
console.log(`Refrisson dev data: ${path.resolve(process.env.DATA_DIR)}`);

if (process.argv.includes("--prepare")) {
  process.exit(0);
}

const shared = spawnSync("pnpm", ["build:shared"], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
if (shared.status !== 0) {
  process.exit(shared.status ?? 1);
}

const child = spawn(
  "pnpm",
  [
    "--parallel",
    "--filter",
    "@refrisson/shared",
    "--filter",
    "@refrisson/api",
    "--filter",
    "@refrisson/web",
    "dev",
  ],
  { cwd: root, stdio: "inherit", env: process.env, detached: process.platform !== "win32" },
);

function stopChild(signal) {
  if (!child.pid) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    if (!child.killed) child.kill(signal);
  }
}

const signalHandlers = new Map();
for (const signal of ["SIGINT", "SIGTERM"]) {
  const handler = () => stopChild(signal);
  signalHandlers.set(signal, handler);
  process.once(signal, handler);
}

child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  for (const [name, handler] of signalHandlers) process.removeListener(name, handler);
  process.exitCode = code ?? (signal ? 1 : 0);
});
