import { eq } from "drizzle-orm";
import type { AppDatabase } from "./db/index.js";
import { userSettings } from "./db/schema.js";

export function resolveAutoApprove(
  db: AppDatabase,
  userId: string,
  conversationValue: boolean | null,
): boolean {
  if (conversationValue !== null) return conversationValue;
  const row = db
    .select({ autoApproveProposals: userSettings.autoApproveProposals })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .get();
  return row?.autoApproveProposals ?? false;
}
