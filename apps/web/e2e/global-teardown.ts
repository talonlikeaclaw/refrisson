import { rm } from "node:fs/promises";

export default async function globalTeardown(): Promise<void> {
  const dataDir = process.env.REFRISSON_E2E_DATA_DIR;
  if (!dataDir) return;
  await rm(dataDir, { recursive: true, force: true });
}
