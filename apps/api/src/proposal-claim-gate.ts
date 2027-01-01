import { proposalReviewPath } from "@refrisson/shared";

export interface ProposalProofEntry {
  kind: "memory" | "note";
  id: string;
  action: string;
  reviewPath: string;
}

export interface ToolOutcome {
  toolName: string;
  isError: boolean;
  details?: unknown;
}

export interface ProposalClaimGateOptions {
  incognito: boolean;
  verifyPending: (kind: "memory" | "note", id: string) => ProposalProofEntry | null;
  pendingCount: () => number;
  holdClaims?: boolean;
}

const TRIGGER_PATTERNS: RegExp[] = [
  /\[\[proposal:/i,
  /\b(?:proposals?|drafts?)\b/i,
  /\b(?:pending|queue|queued|awaiting|waiting|ready|confirmation|confirm\w*|review\w*|proposed|proposing|drafted|drafting)\b/i,
  /\b(?:memor(?:y|ies)|notes?)\b/i,
  /\b(?:i['’]ve|i have)\b/i,
  /\bthere\s+(?:are|is|'s)\b/i,
  /\bkept\s+it\s+as\b/i,
  /\bsaved\s+as\b/i,
];

const PARTIAL_TRIGGER_PHRASES = [
  "[[proposal:",
  "proposal",
  "proposals",
  "draft",
  "drafts",
  "pending",
  "queue",
  "queued",
  "awaiting",
  "waiting",
  "ready",
  "confirmation",
  "confirm",
  "review",
  "proposed",
  "proposing",
  "drafted",
  "drafting",
  "memory",
  "memories",
  "note",
  "notes",
  "i've",
  "i’ve",
  "i have",
  "there are",
  "there is",
  "there's",
  "kept it as",
  "saved as",
];

const MARKER_PATTERN = /\[\[proposal:(memory|note):([^\]\s]+)\]\]/gi;
const REVIEW_PATH_PATTERN = /\/proposals\?kind=(memory|note)&id=([A-Za-z0-9._-]{1,128})/gi;
const OBJECT_NOUN = "(?:proposals?|drafts?|memor(?:y|ies)|notes?)";
const PENDING_WORD = "(?:pending|queued|awaiting|waiting|ready)";
const COMPLETION_WORD = "(?:saved|created|kept|added|proposed|drafted|recorded|stored)";
const COPULA = "(?:is|are|was|were|has been|have been|had been)";

// Only predicated assertions count as claims: an existential/count statement,
// a copula assigning pending/completed status, a first-person completion, or
// a you-have assertion. Merely describing tools ("merging saved memories for
// your review", "I check pending proposals before proposing") is not a claim.
const CLAIM_PATTERNS: RegExp[] = [
  new RegExp(
    String.raw`\bthere\s+(?:are|is)\b[^.!?\n]*?\b${PENDING_WORD}\b[^.!?\n]*?\b${OBJECT_NOUN}\b`,
    "i",
  ),
  new RegExp(
    String.raw`\bthere\s+(?:are|is)\b[^.!?\n]*?\b${OBJECT_NOUN}\b[^.!?\n]*?\b(?:${PENDING_WORD}|in\s+(?:the\s+)?(?:queue|review))\b`,
    "i",
  ),
  new RegExp(
    String.raw`\b${OBJECT_NOUN}\b[^.!?\n]{0,40}?\b${COPULA}\s+(?:now\s+|currently\s+|also\s+)?(?:${PENDING_WORD}|${COMPLETION_WORD}|in\s+(?:the\s+)?(?:queue|review))\b`,
    "i",
  ),
  new RegExp(String.raw`\b${OBJECT_NOUN}\s+(?:\w+\s+){0,1}?${PENDING_WORD}\b`, "i"),
  new RegExp(
    String.raw`\b(?:i've|i have|i had|we've|we have|we had|i|we)\s+(?:\w+\s+){0,2}?${COMPLETION_WORD}\b[^.!?\n]*?\b${OBJECT_NOUN}\b`,
    "i",
  ),
  new RegExp(
    String.raw`\b${COMPLETION_WORD}\s+(?:it|that|this)\s+as\s+(?:a\s+|an\s+|the\s+)?(?:\w+\s+){0,2}?${OBJECT_NOUN}\b`,
    "i",
  ),
  new RegExp(
    String.raw`\byou\s+(?:have|had|'ve)\b[^.!?\n]{0,30}?\b${PENDING_WORD}\b[^.!?\n]{0,20}?\b${OBJECT_NOUN}\b`,
    "i",
  ),
  new RegExp(
    String.raw`\byou\s+(?:have|had|'ve)\b[^.!?\n]{0,30}?\b${OBJECT_NOUN}\b[^.!?\n]{0,30}?\b${PENDING_WORD}\b`,
    "i",
  ),
];

function isProposalClaim(maskedClause: string): boolean {
  return CLAIM_PATTERNS.some((pattern) => pattern.test(maskedClause));
}

function normalize(text: string): string {
  return text.normalize("NFKC").replace(/[’‘]/g, "'").toLowerCase();
}

// Generic system descriptions are not account-state claims: where proposals
// live in the UI, or that they are saved/held for the user's review. Counted
// or existential assertions stay claims.
function isGenericDescription(maskedClause: string): boolean {
  const lower = normalize(maskedClause);
  if (/\bthere\s+(?:are|is)\b/.test(lower)) return false;
  if (
    /\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten|several|multiple)\s+(?:\w+\s+){0,2}?(?:proposals?|drafts?|notes?|memor(?:y|ies))\b/.test(
      lower,
    )
  ) {
    return false;
  }
  if (
    /\b(?:appear|appears|show up|are listed|is listed|can be found|are found|live)\b[^.!?\n]*\b(?:tab|page|screen|inbox)\b/.test(
      lower,
    )
  ) {
    return true;
  }
  if (
    /\b(?:are|is|were|was)\s+(?:saved|kept|stored|held|created)\b[^.!?\n]*\bfor\s+(?:your|the\s+users?)\s+(?:review|confirmation|approval)\b/.test(
      lower,
    )
  ) {
    return true;
  }
  if (
    /\b(?:wait|waits|sit|sits|stay|stays|remain|remains)\b[^.!?\n]*\bfor\s+(?:your|the\s+users?)\s+(?:review|confirmation|approval)\b/.test(
      lower,
    )
  ) {
    return true;
  }
  return false;
}

function maskIgnoredSegments(text: string): string {
  let masked = text;
  masked = masked.replace(/```[\s\S]*?```/g, " ");
  masked = masked.replace(/`[^`]*`/g, " ");
  masked = masked.replace(/"[^"\n]*"/g, " ");
  masked = masked.replace(/“[^”\n]*”/g, " ");
  masked = masked.replace(/^\s*>.*$/gm, " ");
  return masked;
}

function isNegativeOrNonClaim(clause: string): boolean {
  const lower = normalize(clause);
  if (/\?\s*$/.test(clause.trim())) return true;
  if (
    /\b(?:if|when|whenever|suppose|assuming|would|could|should|might|may|for example|e\.g\.|for instance|hypothetically|in case)\b/.test(
      lower,
    )
  ) {
    return true;
  }
  if (
    /^(?:open|check|visit|use|call|click|review|confirm|dismiss|ask|try|go to|see|look at|select|choose)\b/.test(
      lower.trim(),
    )
  ) {
    return true;
  }
  if (/\b(?:you can|you might|you should|ask me|let me know)\b/.test(lower)) return true;
  if (
    /\bno\s+(?:\w+\s+){0,3}(?:proposals?|drafts?|memor(?:y|ies)|notes?)\b/.test(lower) ||
    /\b(?:proposals?|drafts?|memor(?:y|ies)|notes?)\b[^.!?\n]*\b(?:are|is|were|was)?\s*(?:not|never|no longer)\b/.test(
      lower,
    ) ||
    /\bnothing\b[^.!?\n]*\b(?:pending|waiting|queued|awaiting|ready|review|proposal|draft)/.test(
      lower,
    ) ||
    /\b(?:haven't|hasn't|have not|has not|did not|didn't|not yet|nothing)\b/.test(lower) ||
    /\b(?:not|never)\s+(?:\w+\s+){0,3}(?:pending|waiting|queued|awaiting|ready|proposal|draft|notes?|memor)/.test(
      lower,
    )
  ) {
    return true;
  }
  return false;
}

function looksLikeIdOrRawLink(clause: string): boolean {
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(clause)) {
    return true;
  }
  if (/\/proposals\?/i.test(clause)) return true;
  if (/\b(?:memory|note)\s+[A-Za-z0-9_-]{12,}\b/i.test(clause)) return true;
  return false;
}

function kindFilter(clause: string): "memory" | "note" | null {
  const hasMemory = /\bmemor(?:y|ies)\b/i.test(clause);
  const hasNote = /\bnotes?\b/i.test(clause);
  if (hasNote && !hasMemory) return "note";
  if (hasMemory && !hasNote) return "memory";
  return null;
}

function serverEntryText(entry: ProposalProofEntry): string {
  const label = entry.kind === "memory" ? "Memory" : "Note";
  if (entry.action === "delete") {
    return `${label} deletion proposal ready. [Open in Proposals](${entry.reviewPath})`;
  }
  if (entry.action === "merge") {
    return `${label} merge proposal ready. [Open in Proposals](${entry.reviewPath})`;
  }
  return `${label} proposal ready. [Open in Proposals](${entry.reviewPath})`;
}

function serverListText(entries: readonly ProposalProofEntry[]): string {
  if (entries.length === 1 && entries[0]) return serverEntryText(entries[0]);
  return [
    `Pending proposals (${entries.length}):`,
    ...entries.map((entry) => {
      const label = entry.kind === "memory" ? "Memory" : "Note";
      const action =
        entry.action === "delete"
          ? "delete"
          : entry.action === "merge"
            ? "merge"
            : entry.action === "update"
              ? "update"
              : "create";
      return `- ${label} ${action}: [Open in Proposals](${entry.reviewPath})`;
    }),
  ].join("\n");
}

function dedupeProof(entries: readonly ProposalProofEntry[]): ProposalProofEntry[] {
  const seen = new Set<string>();
  const result: ProposalProofEntry[] = [];
  for (const entry of entries) {
    const key = `${entry.kind}:${entry.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
  }
  return result;
}

function isSentenceBoundaryAfter(text: string, index: number): boolean {
  const next = text[index + 1];
  return next === undefined || /\s/.test(next) || next === '"' || next === ")" || next === "]";
}

function spanStart(text: string, index: number): number {
  let start = index;
  while (start > 0) {
    const ch = text[start - 1];
    if (ch === "\n") break;
    if ((ch === "." || ch === "!" || ch === "?") && isSentenceBoundaryAfter(text, start - 1)) {
      break;
    }
    start -= 1;
  }
  while (start < index && /\s/.test(text[start] ?? "")) start += 1;
  return start;
}

function clauseEnd(text: string, from: number): number {
  for (let index = from; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "\n") return index + 1;
    if ((ch === "!" || ch === "?" || ch === ".") && isSentenceBoundaryAfter(text, index)) {
      return index + 1;
    }
  }
  return -1;
}

function partialTriggerSuffixLength(text: string): number {
  const lower = text.toLowerCase();
  let max = 0;
  for (const phrase of PARTIAL_TRIGGER_PHRASES) {
    const phraseLower = phrase.toLowerCase();
    for (let length = Math.min(phraseLower.length - 1, lower.length); length >= 1; length -= 1) {
      const suffix = lower.slice(lower.length - length);
      if (!phraseLower.startsWith(suffix)) continue;
      // Only hold a suffix that starts at a word boundary.
      const before = lower.length - length - 1;
      if (before >= 0 && /[\p{L}\p{N}]/u.test(lower[before] ?? "")) continue;
      if (length > max) max = length;
      break;
    }
  }
  return max;
}

interface WaitCheckpoint {
  chunks: string[];
  triggerEnd: number;
  patternIndex: number;
  matchText: string;
  lastCodeUnit: string;
  delimiterSensitive: boolean;
}

export class ProposalClaimGate {
  private readonly options: ProposalClaimGateOptions;
  private readonly proof = new Map<string, ProposalProofEntry>();
  private resurfaceListing:
    | { entries: ProposalProofEntry[]; count: number; resurface: true }
    | undefined;
  private resurfaceEmpty = false;
  private resurfacePositive = false;
  private readonly trustedChatLinks = new Set<string>();
  private readonly autoAccepted: Array<{ kind: "memory" | "note"; id: string }> = [];
  private claimsReleased = false;
  private rawChunks: string[] = [];
  private buffer = "";
  private emitted = "";
  private wait: WaitCheckpoint | null = null;

  constructor(options: ProposalClaimGateOptions) {
    this.options = options;
  }

  rawText(): string {
    return this.rawChunks.join("");
  }

  emittedText(): string {
    return this.emitted;
  }

  addProof(entry: ProposalProofEntry): void {
    const reviewPath = proposalReviewPath(entry.kind, entry.id);
    this.proof.set(`${entry.kind}:${entry.id}`, {
      kind: entry.kind,
      id: entry.id,
      action: entry.action,
      reviewPath,
    });
  }

  removeProof(kind: "memory" | "note", id: string): void {
    this.proof.delete(`${kind}:${id}`);
    if (this.resurfaceListing) {
      this.resurfaceListing = {
        ...this.resurfaceListing,
        entries: this.resurfaceListing.entries.filter(
          (entry) => !(entry.kind === kind && entry.id === id),
        ),
      };
    }
  }

  markAutoAccepted(kind: "memory" | "note", id: string): void {
    this.removeProof(kind, id);
    if (!this.autoAccepted.some((entry) => entry.kind === kind && entry.id === id)) {
      this.autoAccepted.push({ kind, id });
    }
  }

  releaseHeldClaims(): string[] {
    this.claimsReleased = true;
    return this.processBuffer(false);
  }

  observeToolOutcome(outcome: ToolOutcome): void {
    if (outcome.isError) return;
    const details = outcome.details;
    if (!details || typeof details !== "object") return;
    const record = details as Record<string, unknown>;
    const rawItems = Array.isArray(record.items) ? record.items : [];
    const parsed: ProposalProofEntry[] = [];
    for (const item of rawItems) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      const kind = entry.kind === "memory" || entry.kind === "note" ? entry.kind : null;
      const id = typeof entry.id === "string" ? entry.id : null;
      const action = typeof entry.action === "string" ? entry.action : null;
      if (!kind || !id || !action) continue;
      parsed.push({
        kind,
        id,
        action,
        reviewPath: proposalReviewPath(kind, id),
      });
    }
    const topKind = record.kind === "memory" || record.kind === "note" ? record.kind : null;
    const topId = typeof record.id === "string" ? record.id : null;
    const topAction = typeof record.action === "string" ? record.action : null;
    if (topKind && topId && topAction) {
      parsed.push({
        kind: topKind,
        id: topId,
        action: topAction,
        reviewPath: proposalReviewPath(topKind, topId),
      });
    }
    for (const entry of parsed) this.addProof(entry);
    if (outcome.toolName === "conversation_search" || outcome.toolName === "conversation_read") {
      for (const item of rawItems) {
        if (!item || typeof item !== "object") continue;
        const itemRecord = item as Record<string, unknown>;
        if (typeof itemRecord.url === "string" && itemRecord.url.startsWith("/?conversation=")) {
          this.trustedChatLinks.add(itemRecord.url);
        }
        if (typeof itemRecord.conversationId === "string") {
          const base = `/?conversation=${encodeURIComponent(itemRecord.conversationId)}`;
          if (typeof itemRecord.messageId === "string") {
            this.trustedChatLinks.add(
              `${base}&message=${encodeURIComponent(itemRecord.messageId)}`,
            );
          } else {
            this.trustedChatLinks.add(base);
          }
        }
      }
      if (typeof record.conversationId === "string") {
        this.trustedChatLinks.add(`/?conversation=${encodeURIComponent(record.conversationId)}`);
      }
    }
    if (outcome.toolName === "pending_proposals_list" && record.resurface === true) {
      const count =
        typeof record.count === "number" && Number.isFinite(record.count)
          ? Math.max(0, Math.trunc(record.count))
          : parsed.length;
      this.resurfaceListing = {
        entries: dedupeProof(parsed),
        count,
        resurface: true,
      };
      if (count === 0) this.resurfaceEmpty = true;
      else this.resurfacePositive = true;
    }
  }

  pushDelta(delta: string): string[] {
    this.rawChunks.push(delta);
    if (this.wait) {
      const wait = this.wait;
      const atFrontier = wait.chunks.length === 0 && wait.triggerEnd === this.buffer.length;
      wait.chunks.push(delta);
      if (this.shouldExitWait(wait, delta, atFrontier)) {
        this.buffer += wait.chunks.join("");
        this.wait = null;
        return this.processBuffer(false);
      }
      wait.lastCodeUnit = delta.slice(-1);
      return [];
    }
    this.buffer += delta;
    return this.processBuffer(false);
  }

  private shouldExitWait(wait: WaitCheckpoint, delta: string, atFrontier: boolean): boolean {
    if (clauseEnd(wait.lastCodeUnit + delta, 0) !== -1) return true;
    if (
      atFrontier &&
      delta.length > 0 &&
      /[A-Za-z0-9_]/.test(delta[0] ?? "") &&
      wait.patternIndex !== 0 &&
      !/^(confirm|review)/i.test(wait.matchText)
    ) {
      return true;
    }
    if (wait.delimiterSensitive && /[`"”’]/.test(delta)) return true;
    return false;
  }

  private joinWaitChunks() {
    if (!this.wait) return;
    this.buffer += this.wait.chunks.join("");
    this.wait = null;
  }

  discard(): void {
    this.buffer = "";
    this.wait = null;
  }

  finish(): string[] {
    const outputs = this.processBuffer(true);
    if (this.resurfaceEmpty && this.emitted.trim().length === 0) {
      const text = "There are no pending proposals.";
      this.emitted += text;
      outputs.push(text);
    }
    if (this.resurfacePositive && this.resurfaceListing) {
      const verified: ProposalProofEntry[] = [];
      for (const entry of this.resurfaceListing.entries) {
        const current = this.options.verifyPending(entry.kind, entry.id);
        if (current) verified.push(current);
      }
      if (
        verified.length > 0 &&
        verified.some((entry) => !this.emitted.includes(entry.reviewPath))
      ) {
        const block = `\n\n${serverListText(verified)}`;
        this.emitted += block;
        outputs.push(block);
      }
    }
    if (this.autoAccepted.length > 0) {
      const receipts = this.autoAccepted
        .map((entry) =>
          entry.kind === "note" ? "Automatically saved a note." : "Automatically saved a memory.",
        )
        .join(" ");
      const block = `${this.emitted.trim().length > 0 ? "\n\n" : ""}${receipts}`;
      this.emitted += block;
      outputs.push(block);
      this.autoAccepted.length = 0;
    }
    return outputs;
  }

  private sanitizeLinks(text: string): string {
    return text.replace(/\[([^\]\n]*)\]\(([^)\s]+)\)/g, (match, label: string, target: string) => {
      if (target.startsWith("/proposals?")) {
        const proposal = /^\/proposals\?kind=(memory|note)&id=([A-Za-z0-9._-]{1,128})$/.exec(
          target,
        );
        if (!proposal) return label;
        const kind = proposal[1] === "memory" ? "memory" : "note";
        const id = proposal[2] ?? "";
        if (!this.proof.has(`${kind}:${id}`)) return label;
        if (!this.options.verifyPending(kind, id)) return label;
        return match;
      }
      if (target.startsWith("/?conversation=")) {
        return this.trustedChatLinks.has(target) ? match : label;
      }
      return match;
    });
  }

  private emit(text: string): string[] {
    if (text.length === 0) return [];
    const safe = this.sanitizeLinks(text);
    if (safe.length === 0) return [];
    this.emitted += safe;
    return [safe];
  }

  private processBuffer(final: boolean): string[] {
    if (final) this.joinWaitChunks();
    const outputs: string[] = [];
    while (this.buffer.length > 0) {
      const triggerInfo = this.findTriggerInfo(this.buffer);
      const trigger = triggerInfo?.start ?? -1;
      if (!final && !this.claimsReleased && trigger !== -1 && this.options.holdClaims === true) {
        const holdStart = spanStart(this.buffer, trigger);
        const clauseEndAt = clauseEnd(this.buffer, Math.max(trigger, 0));
        const span = this.buffer.slice(holdStart, clauseEndAt === -1 ? undefined : clauseEndAt);
        const maskedSpan = maskIgnoredSegments(span);
        const claimLike =
          [...maskedSpan.matchAll(MARKER_PATTERN)].length > 0 || isProposalClaim(maskedSpan);
        if (this.proof.size > 0 || this.autoAccepted.length > 0 || claimLike) {
          if (holdStart > 0) {
            outputs.push(...this.emit(this.buffer.slice(0, holdStart)));
            this.buffer = this.buffer.slice(holdStart);
          }
          break;
        }
      }
      if (trigger === -1) {
        if (this.autoAccepted.length > 0) {
          outputs.push(...this.emit(this.evaluateClause(this.buffer)));
          this.buffer = "";
          break;
        }
        if (final) {
          outputs.push(...this.emit(this.buffer));
          this.buffer = "";
          break;
        }
        const hold = partialTriggerSuffixLength(this.buffer);
        const safeLength = this.buffer.length - hold;
        if (safeLength > 0) {
          outputs.push(...this.emit(this.buffer.slice(0, safeLength)));
          this.buffer = this.buffer.slice(safeLength);
        }
        break;
      }
      const start = spanStart(this.buffer, trigger);
      if (start > 0) {
        const prefix = this.buffer.slice(0, start);
        outputs.push(
          ...this.emit(this.autoAccepted.length > 0 ? this.evaluateClause(prefix) : prefix),
        );
        this.buffer = this.buffer.slice(start);
        continue;
      }
      const end = clauseEnd(this.buffer, Math.max(trigger, 0));
      if (end === -1) {
        if (!final) {
          if (triggerInfo) {
            const throughMatch = this.buffer.slice(0, triggerInfo.end);
            this.wait = {
              chunks: [],
              triggerEnd: triggerInfo.end,
              patternIndex: triggerInfo.patternIndex,
              matchText: triggerInfo.matchText,
              lastCodeUnit: this.buffer.slice(-1),
              delimiterSensitive: /[`"“]/.test(throughMatch),
            };
          }
          break;
        }
        const clause = this.buffer;
        this.buffer = "";
        outputs.push(...this.emit(this.evaluateClause(clause)));
        break;
      }
      const clause = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end);
      outputs.push(...this.emit(this.evaluateClause(clause)));
    }
    return outputs;
  }

  private findTriggerInfo(
    text: string,
  ): { start: number; end: number; patternIndex: number; matchText: string } | null {
    // Mask quotes for trigger detection so quoted text does not start a claim,
    // but keep the original indices by replacing masked characters with spaces.
    let masked = text;
    const mask = (pattern: RegExp) => {
      masked = masked.replace(pattern, (match) => " ".repeat(match.length));
    };
    mask(/```[\s\S]*?```/g);
    mask(/`[^`]*`/g);
    masked = masked.replace(/"[^"\n]*"/g, (match) => " ".repeat(match.length));
    masked = masked.replace(/“[^”\n]*”/g, (match) => " ".repeat(match.length));
    let earliest: { start: number; end: number; patternIndex: number; matchText: string } | null =
      null;
    for (let patternIndex = 0; patternIndex < TRIGGER_PATTERNS.length; patternIndex += 1) {
      const pattern = TRIGGER_PATTERNS[patternIndex];
      if (!pattern) continue;
      const match = pattern.exec(masked);
      if (!match || match.index === undefined) continue;
      if (earliest === null || match.index < earliest.start) {
        earliest = {
          start: match.index,
          end: match.index + match[0].length,
          patternIndex,
          matchText: match[0],
        };
      }
    }
    return earliest;
  }

  private verifyMarkerEntries(clause: string): ProposalProofEntry[] | null {
    const markers: Array<{ kind: "memory" | "note"; id: string }> = [];
    for (const match of clause.matchAll(MARKER_PATTERN)) {
      const kind = match[1];
      const id = match[2];
      if ((kind === "memory" || kind === "note") && id) {
        markers.push({ kind, id });
      }
    }
    if (markers.length === 0) return null;
    const verified: ProposalProofEntry[] = [];
    for (const marker of markers) {
      if (!this.proof.has(`${marker.kind}:${marker.id}`)) return [];
      const current = this.options.verifyPending(marker.kind, marker.id);
      if (!current) return [];
      verified.push(current);
    }
    return dedupeProof(verified);
  }

  private eligibleProof(clause: string): ProposalProofEntry[] {
    const filter = kindFilter(clause);
    const source =
      this.resurfaceListing !== undefined
        ? this.resurfaceListing.entries
        : [...this.proof.values()];
    const filtered = filter ? source.filter((entry) => entry.kind === filter) : source;
    const verified: ProposalProofEntry[] = [];
    for (const entry of filtered) {
      const current = this.options.verifyPending(entry.kind, entry.id);
      if (current) verified.push(current);
    }
    return dedupeProof(verified);
  }

  private suppressionText(): string {
    if (this.options.incognito) return "Proposals are unavailable in incognito.";
    let count = 0;
    try {
      count = Math.max(0, this.options.pendingCount());
    } catch {
      count = 0;
    }
    return count === 0
      ? "There are no pending proposals."
      : "I could not verify that proposal. Open Proposals to check the queue.";
  }

  private isStalePendingFollowup(clause: string): boolean {
    if (this.autoAccepted.length === 0) return false;
    const filtered = kindFilter(clause);
    if (filtered && !this.autoAccepted.some((entry) => entry.kind === filtered)) return false;
    const lower = normalize(clause);
    return (
      /\b(?:not\s+(?:yet\s+)?(?:saved|applied|added|created|updated)|hasn't\s+been|isn't\s+saved|is\s+not\s+(?:yet\s+)?(?:saved|applied|added|created|updated))\b/.test(
        lower,
      ) ||
      /\b(?:pending|awaiting|waiting\s+for|needs?)\b[^.!?\n]*\b(?:review|confirmation|approval|proposals?)\b/.test(
        lower,
      ) ||
      /\b(?:review|confirm|approve|open|visit|check)\b[^.!?\n]*\b(?:proposals?|proposal|pending|queue)\b/.test(
        lower,
      )
    );
  }

  private evaluateClause(clause: string): string {
    const masked = maskIgnoredSegments(clause);
    const reviewRefs = [...masked.matchAll(REVIEW_PATH_PATTERN)]
      .map((match) => ({
        kind: match[1] === "memory" ? ("memory" as const) : ("note" as const),
        id: match[2] ?? "",
      }))
      .filter((ref) => ref.id.length > 0);
    if (reviewRefs.length > 0) {
      const accepted = reviewRefs.filter((ref) =>
        this.autoAccepted.some((entry) => entry.kind === ref.kind && entry.id === ref.id),
      );
      if (accepted.length > 0) {
        if (accepted.length === reviewRefs.length) return "";
        const pending: ProposalProofEntry[] = [];
        for (const ref of reviewRefs) {
          if (accepted.some((entry) => entry.kind === ref.kind && entry.id === ref.id)) continue;
          const current = this.options.verifyPending(ref.kind, ref.id);
          if (current) pending.push(current);
        }
        return pending.length > 0 ? serverListText(dedupeProof(pending)) : "";
      }
    }
    if (this.isStalePendingFollowup(masked)) return "";
    const markers = [...masked.matchAll(MARKER_PATTERN)];
    const hasClaimTerms = isProposalClaim(masked);
    if (markers.length === 0 && !hasClaimTerms) return clause;
    if (markers.length === 0 && isNegativeOrNonClaim(masked)) return clause;
    if (markers.length > 0) {
      if (
        markers.every((marker) =>
          this.autoAccepted.some((entry) => entry.kind === marker[1] && entry.id === marker[2]),
        )
      ) {
        return "";
      }
      const verified = this.verifyMarkerEntries(masked);
      if (verified && verified.length > 0) {
        return `${serverListText(verified)}${clause.trimEnd().endsWith(".") ? "" : ""}`;
      }
      return this.suppressionText();
    }
    if (looksLikeIdOrRawLink(masked)) return this.suppressionText();
    if (isGenericDescription(masked)) return clause;
    const verified = this.eligibleProof(masked);
    if (verified.length > 0) return serverListText(verified);
    if (this.autoAccepted.length > 0) {
      const filter = kindFilter(masked);
      if (this.autoAccepted.some((entry) => !filter || entry.kind === filter)) return "";
    }
    return this.suppressionText();
  }
}
