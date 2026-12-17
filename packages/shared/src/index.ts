import { z } from "zod";

export const APP_NAME = "Refrisson" as const;

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("refrisson-api"),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const versionResponseSchema = z.object({
  name: z.literal(APP_NAME),
  version: z.string().min(1),
});
export type VersionResponse = z.infer<typeof versionResponseSchema>;

const providerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "Provider must be a lowercase name");

export const providerCredentialInputSchema = z.object({
  provider: providerNameSchema,
  apiKey: z.string().trim().min(4).max(4096),
});
export type ProviderCredentialInput = z.infer<typeof providerCredentialInputSchema>;

export const providerCredentialMetadataSchema = z.object({
  id: z.uuid(),
  provider: providerNameSchema,
  lastFour: z.string().length(4),
  algorithm: z.literal("aes-256-gcm"),
  keyVersion: z.number().int().min(1),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type ProviderCredentialMetadata = z.infer<typeof providerCredentialMetadataSchema>;

export const providerCredentialListResponseSchema = z.object({
  credentials: z.array(providerCredentialMetadataSchema),
});
export type ProviderCredentialListResponse = z.infer<typeof providerCredentialListResponseSchema>;

export const providerCredentialTestResponseSchema = z.object({
  ok: z.literal(true),
  provider: providerNameSchema,
  lastFour: z.string().length(4),
  testedAt: z.iso.datetime(),
});
export type ProviderCredentialTestResponse = z.infer<typeof providerCredentialTestResponseSchema>;

export const providerCredentialDeleteResponseSchema = z.object({
  ok: z.literal(true),
});
export type ProviderCredentialDeleteResponse = z.infer<
  typeof providerCredentialDeleteResponseSchema
>;

export const sourceKindSchema = z.enum(["memory", "web", "note"]);
export type SourceKind = z.infer<typeof sourceKindSchema>;

export const citationSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().min(1),
  kind: sourceKindSchema,
  title: z.string().min(1),
  meta: z.string().optional(),
  snippet: z.string().optional(),
  quote: z.string().optional(),
  url: z.url().optional(),
});
export type Citation = z.infer<typeof citationSchema>;

export const memoryProposalSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  reason: z.string().optional(),
  sourceMessageId: z.string().optional(),
});
export type MemoryProposal = z.infer<typeof memoryProposalSchema>;

export const chatStreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message.delta"), delta: z.string().min(1) }),
  z.object({
    type: z.literal("tool.start"),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    args: z.unknown(),
  }),
  z.object({
    type: z.literal("tool.result"),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    isError: z.boolean(),
    output: z.string(),
  }),
  z.object({ type: z.literal("citation"), citation: citationSchema }),
  z.object({ type: z.literal("memory.proposed"), proposal: memoryProposalSchema }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), message: z.string().min(1) }),
]);
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;

export const demoChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  search: z.boolean().default(true),
});
export type DemoChatRequest = z.infer<typeof demoChatRequestSchema>;

export const chatRoleSchema = z.enum(["user", "assistant"]);
export type ChatRole = z.infer<typeof chatRoleSchema>;

export const chatMessageSchema = z.object({
  id: z.string().min(1),
  role: chatRoleSchema,
  text: z.string(),
  citations: z.array(citationSchema).default([]),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const demoConversationSchema = z.object({
  title: z.string().min(1),
  messages: z.array(chatMessageSchema),
  proposal: memoryProposalSchema.nullable(),
});
export type DemoConversation = z.infer<typeof demoConversationSchema>;

export const memorySource: Citation = {
  id: "demo-memory-fence-paint",
  index: 2,
  kind: "memory",
  title: "Fence paint — sage green",
  meta: "Reviewed 12 Nov · Demo data",
  snippet: "Garden fence paint colour.",
};

export const webSource: Citation = {
  id: "demo-web-weekend-forecast",
  index: 1,
  kind: "web",
  title: "Example Weather — Saturday forecast",
  meta: "example.com · Demo source",
  snippet: "Dry morning, light rain from early afternoon.",
  quote: "Light rain is likely from early afternoon. The morning stays dry.",
  url: "https://example.com/weather/saturday",
};

const defaultProposal: MemoryProposal = {
  id: "demo-proposal-fence-saturday",
  text: "Plan to paint the garden fence on Saturday morning.",
  reason: "From today's plan",
  sourceMessageId: "demo-message-assistant",
};

export const demoConversation: DemoConversation = {
  title: "Kitchen & garden",
  messages: [
    {
      id: "demo-message-user",
      role: "user",
      text: "Will it rain on Saturday? I want to paint the garden fence.",
      citations: [],
    },
    {
      id: "demo-message-assistant",
      role: "assistant",
      text: "Saturday looks dry until early afternoon, then light rain arrives around 2 pm [1]. You saved sage green paint for the garden fence [2].",
      citations: [webSource, memorySource],
    },
  ],
  proposal: defaultProposal,
};

function chunkText(text: string): string[] {
  const words = text.match(/\S+\s*/g) ?? [];
  const chunks: string[] = [];
  for (let index = 0; index < words.length; index += 3) {
    chunks.push(words.slice(index, index + 3).join(""));
  }
  return chunks;
}

export function buildDemoChatEvents(request: DemoChatRequest): ChatStreamEvent[] {
  const quoted =
    request.message.length > 80 ? `${request.message.slice(0, 77)}...` : request.message;
  const events: ChatStreamEvent[] = [];
  const citations = request.search ? [webSource, memorySource] : [memorySource];
  const reply = request.search
    ? `Demo reply for "${quoted}". Saturday looks dry until early afternoon, then light rain arrives around 2 pm [1]. You saved sage green paint for the garden fence [2].`
    : `Demo reply for "${quoted}". You saved sage green paint for the garden fence [1].`;

  for (const citation of citations) {
    events.push({ type: "citation", citation });
  }
  for (const delta of chunkText(reply)) {
    events.push({ type: "message.delta", delta });
  }
  events.push({ type: "memory.proposed", proposal: defaultProposal });
  events.push({ type: "done" });
  return events;
}
