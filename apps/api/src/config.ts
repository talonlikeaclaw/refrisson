import path from "node:path";

export interface DataConfig {
  dataDir: string;
  databasePath: string;
  vaultRoot: string;
}

export function loadDataConfig(env: NodeJS.ProcessEnv = process.env): DataConfig {
  const dataDir = path.resolve(env.DATA_DIR ?? "./data");
  const databasePath = env.DATABASE_PATH
    ? path.resolve(env.DATABASE_PATH)
    : path.join(dataDir, "refrisson.sqlite");
  const vaultRoot = env.VAULT_ROOT ? path.resolve(env.VAULT_ROOT) : path.join(dataDir, "vaults");

  return { dataDir, databasePath, vaultRoot };
}
