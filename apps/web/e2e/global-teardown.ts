import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export default async function globalTeardown(): Promise<void> {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const repoId = createHash("sha256").update(repoRoot).digest("hex").slice(0, 8);
  await rm(path.join(tmpdir(), `refrisson-e2e-${repoId}`), { recursive: true, force: true });
}
