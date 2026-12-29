import { z } from "zod";

const claimTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .transform((value) => value.trim().toLowerCase());

const claimWindowSchema = z
  .object({ from: z.iso.datetime(), until: z.iso.datetime() })
  .refine((window) => window.from < window.until, { message: "Window must be forward" });

const claimBase = {
  subject: claimTextSchema,
  predicate: claimTextSchema,
  value: claimTextSchema,
  context: z
    .string()
    .trim()
    .max(128)
    .transform((value) => value.trim().toLowerCase()),
  assertedAt: z.iso.datetime(),
  window: claimWindowSchema.nullable(),
};

export const memoryClaimSchema = z.discriminatedUnion("kind", [
  z.object({
    ...claimBase,
    kind: z.literal("preference"),
    predicate: z.literal("prefer"),
    polarity: z.enum(["for", "against"]),
    slot: claimTextSchema.nullable(),
  }),
  z.object({
    ...claimBase,
    kind: z.literal("habit"),
    frequency: z.enum(["usual", "always", "sometimes", "never", "stopped"]),
  }),
  z.object({
    ...claimBase,
    kind: z.literal("plan"),
    state: z.enum(["planned", "done", "cancelled", "superseded"]),
  }),
]);
export type MemoryClaim = z.infer<typeof memoryClaimSchema>;
export type MemoryPreferenceClaim = Extract<MemoryClaim, { kind: "preference" }>;
export type MemoryHabitClaim = Extract<MemoryClaim, { kind: "habit" }>;
export type MemoryPlanClaim = Extract<MemoryClaim, { kind: "plan" }>;

const ACTIVITIES: Array<{ base: string; third: string; gerund: string }> = [
  { base: "paint", third: "paints", gerund: "painting" },
  { base: "repaint", third: "repaints", gerund: "repainting" },
  { base: "clean", third: "cleans", gerund: "cleaning" },
  { base: "water", third: "waters", gerund: "watering" },
  { base: "repair", third: "repairs", gerund: "repairing" },
  { base: "replace", third: "replaces", gerund: "replacing" },
  { base: "install", third: "installs", gerund: "installing" },
  { base: "visit", third: "visits", gerund: "visiting" },
  { base: "book", third: "books", gerund: "booking" },
  { base: "renew", third: "renews", gerund: "renewing" },
];
function baseActionForForm(form: string): string | undefined {
  const activity = ACTIVITIES.find((a) => a.base === form || a.third === form || a.gerund === form);
  return activity?.base;
}

function habitActionForForm(form: string): string | undefined {
  const base = baseActionForForm(form);
  if (!base) return undefined;
  return base === "repaint" ? "paint" : base;
}

const MILK_VALUES = new Map([
  ["oat milk", "oat milk"],
  ["cow's milk", "cow's milk"],
  ["cow milk", "cow's milk"],
  ["soy milk", "soy milk"],
  ["almond milk", "almond milk"],
  ["dairy milk", "dairy milk"],
]);

const SUBJECT_STOPWORDS = new Set([
  "always",
  "sometimes",
  "never",
  "not",
  "really",
  "just",
  "preferred",
  "prefer",
  "prefers",
  "plan",
  "plans",
  "to",
  "finished",
  "completed",
  "cancelled",
  "canceled",
  "superseded",
  "stopped",
  "like",
  "likes",
  "dislike",
  "dislikes",
]);

const WEEKDAY_TAIL =
  /\bon (monday|tuesday|wednesday|thursday|friday|saturday|sunday)( (morning|afternoon|evening|night))?$/;

function normalizeSubject(raw: string | undefined): string | null {
  if (raw === undefined) return "user";
  let subject = raw.trim();
  if (subject === "") return "user";
  if (subject === "i") return "user";
  if (subject.endsWith("'s")) subject = subject.slice(0, -2).trim();
  if (subject === "the user" || subject === "user") return "user";
  if (subject.startsWith("the ")) subject = subject.slice(4).trim();
  if (subject === "i") return "user";
  const words = subject.split(" ");
  if (words.length === 0 || words.length > 3) return null;
  if (words.some((word) => !/^[a-z][a-z'-]*$/.test(word) || SUBJECT_STOPWORDS.has(word))) {
    return null;
  }
  return subject;
}

function stripArticle(value: string): string {
  return value.replace(/^(the|a|an) /, "").trim();
}

function splitContext(raw: string): { value: string; context: string } {
  let best: { index: number; length: number } | null = null;
  for (const marker of [" in ", " with ", " for "]) {
    const index = raw.lastIndexOf(marker);
    if (index > 0 && (!best || index > best.index)) best = { index, length: marker.length };
  }
  if (!best) return { value: raw.trim(), context: "" };
  const value = raw.slice(0, best.index).trim();
  const context = raw.slice(best.index + best.length).trim();
  if (!value || !context) return { value: raw.trim(), context: "" };
  return { value, context };
}

function validDateString(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

function dayAfter(dateString: string): string {
  const date = new Date(`${dateString}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString();
}

const PREFERENCE_VERBS: Array<{ phrase: string; polarity: "for" | "against" }> = [
  { phrase: "does not like", polarity: "against" },
  { phrase: "doesn't like", polarity: "against" },
  { phrase: "do not like", polarity: "against" },
  { phrase: "don't like", polarity: "against" },
  { phrase: "does not prefer", polarity: "against" },
  { phrase: "doesn't prefer", polarity: "against" },
  { phrase: "do not prefer", polarity: "against" },
  { phrase: "don't prefer", polarity: "against" },
  { phrase: "dislikes", polarity: "against" },
  { phrase: "dislike", polarity: "against" },
  { phrase: "prefers", polarity: "for" },
  { phrase: "prefer", polarity: "for" },
  { phrase: "likes", polarity: "for" },
  { phrase: "like", polarity: "for" },
];

function parseExplicitSlot(
  rest: string,
  base: { assertedAt: string; window: MemoryClaim["window"] },
): MemoryClaim | undefined {
  const patterns: Array<{ regex: RegExp; subjectGroup: number | null }> = [
    { regex: /^my preferred (.+?) is (.+)$/, subjectGroup: null },
    { regex: /^(.+?)'s preferred (.+?) is (.+)$/, subjectGroup: 1 },
    { regex: /^the user preferred (.+?) is (.+)$/, subjectGroup: null },
    { regex: /^preferred (.+?) is (.+)$/, subjectGroup: null },
  ];
  for (const pattern of patterns) {
    const match = pattern.regex.exec(rest);
    if (!match) continue;
    const subject =
      pattern.subjectGroup === null ? "user" : normalizeSubject(match[pattern.subjectGroup]);
    if (!subject) return undefined;
    const slotGroup = pattern.subjectGroup === null ? 1 : 2;
    const valueGroup = pattern.subjectGroup === null ? 2 : 3;
    const slot = stripArticle((match[slotGroup] ?? "").trim());
    const rawValue = stripArticle((match[valueGroup] ?? "").trim());
    if (!slot || !rawValue || slot.length > 128 || rawValue.length > 128) return undefined;
    return {
      ...base,
      kind: "preference",
      subject,
      predicate: "prefer",
      value: MILK_VALUES.get(rawValue) ?? rawValue,
      context: "",
      polarity: "for",
      slot,
    };
  }
  return undefined;
}

function parsePreference(
  rest: string,
  base: { assertedAt: string; window: MemoryClaim["window"] },
): MemoryClaim | undefined {
  for (const verb of PREFERENCE_VERBS) {
    const regex = new RegExp(`^(?:(.+?) )?${verb.phrase.replace(/ /g, "\\s+")} (.+)$`);
    const match = regex.exec(rest);
    if (!match) continue;
    const subject = normalizeSubject(match[1]);
    if (!subject) return undefined;
    const split = splitContext(stripArticle((match[2] ?? "").trim()));
    const value = stripArticle(split.value);
    if (!value || value.length > 128 || split.context.length > 128) return undefined;
    const canonicalValue = MILK_VALUES.get(value) ?? value;
    return {
      ...base,
      kind: "preference",
      subject,
      predicate: "prefer",
      value: canonicalValue,
      context: split.context,
      polarity: verb.polarity,
      slot: MILK_VALUES.has(value) ? "milk" : null,
    };
  }
  return undefined;
}

function parsePlan(
  rest: string,
  base: { assertedAt: string; window: MemoryClaim["window"] },
): MemoryClaim | undefined {
  type PlanHit = {
    subject: string | undefined;
    state: MemoryPlanClaim["state"];
    verbWord: string;
    objectRaw: string;
  };
  let hit: PlanHit | undefined;
  const planned = /^(?:(.+?) )?(?:plans?|plan) to (\S+) (.+)$/.exec(rest);
  if (planned) {
    hit = {
      subject: planned[1],
      state: "planned",
      verbWord: planned[2] ?? "",
      objectRaw: planned[3] ?? "",
    };
  } else {
    const terminalTo =
      /^(?:(.+?) )?(completed|cancelled|canceled|superseded) the plan to (\S+) (.+)$/.exec(rest);
    if (terminalTo) {
      const stateWord = terminalTo[2] ?? "";
      hit = {
        subject: terminalTo[1],
        state:
          stateWord === "completed"
            ? "done"
            : stateWord === "superseded"
              ? "superseded"
              : "cancelled",
        verbWord: terminalTo[3] ?? "",
        objectRaw: terminalTo[4] ?? "",
      };
    }
  }
  if (hit) {
    const subject = normalizeSubject(hit.subject);
    if (!subject) return undefined;
    const isBase = ACTIVITIES.some((a) => a.base === hit?.verbWord);
    const action = isBase ? hit.verbWord : undefined;
    if (!action) return undefined;
    const object = stripArticle(hit.objectRaw.trim());
    if (!object || WEEKDAY_TAIL.test(object)) return undefined;
    return {
      ...base,
      kind: "plan",
      subject,
      predicate: action,
      value: object,
      context: "",
      state: hit.state,
    };
  }
  const finished = /^(?:(.+?) )?finished (\S+) (.+)$/.exec(rest);
  if (finished) {
    const subject = normalizeSubject(finished[1]);
    if (!subject) return undefined;
    const action = baseActionForForm(finished[2] ?? "");
    if (!action) return undefined;
    const object = stripArticle((finished[3] ?? "").trim());
    if (!object || WEEKDAY_TAIL.test(object)) return undefined;
    return {
      ...base,
      kind: "plan",
      subject,
      predicate: action,
      value: object,
      context: "",
      state: "done",
    };
  }
  const terminal = /^(?:(.+?) )?(completed|cancelled|canceled|superseded) the (.+)$/.exec(rest);
  if (terminal && (terminal[3] ?? "").endsWith(" plan")) {
    const subject = normalizeSubject(terminal[1]);
    if (!subject) return undefined;
    const inner = (terminal[3] ?? "").slice(0, -" plan".length).trim();
    const words = inner.split(" ");
    const gerund = words.pop() ?? "";
    const action = baseActionForForm(gerund);
    if (!action || words.length === 0) return undefined;
    const object = stripArticle(words.join(" "));
    if (!object || WEEKDAY_TAIL.test(object)) return undefined;
    const stateWord = terminal[2] ?? "";
    const state: MemoryPlanClaim["state"] =
      stateWord === "completed" ? "done" : stateWord === "superseded" ? "superseded" : "cancelled";
    return { ...base, kind: "plan", subject, predicate: action, value: object, context: "", state };
  }
  return undefined;
}

function habitFrom(
  subjectRaw: string | undefined,
  frequency: MemoryHabitClaim["frequency"],
  verbWord: string,
  rawObject: string,
  base: { assertedAt: string; window: MemoryClaim["window"] },
): MemoryClaim | undefined {
  const subject = normalizeSubject(subjectRaw);
  if (!subject) return undefined;
  const action = habitActionForForm(verbWord);
  if (!action) return undefined;
  const split = splitContext(stripArticle(rawObject.trim()));
  const object = stripArticle(split.value);
  if (!object || object.length > 128 || split.context.length > 128) return undefined;
  return {
    ...base,
    kind: "habit",
    subject,
    predicate: action,
    value: object,
    context: split.context,
    frequency,
  };
}

function parseHabit(
  rest: string,
  base: { assertedAt: string; window: MemoryClaim["window"] },
): MemoryClaim | undefined {
  const stopped = /^(?:(.+?) )?stopped (\S+) (.+)$/.exec(rest);
  if (stopped) return habitFrom(stopped[1], "stopped", stopped[2] ?? "", stopped[3] ?? "", base);
  const negated = /^(?:(.+?) )?(?:do not|does not|don't|doesn't) (\S+) (.+)$/.exec(rest);
  if (negated) return habitFrom(negated[1], "stopped", negated[2] ?? "", negated[3] ?? "", base);
  const frequent = /^(?:(.+?) )?(always|sometimes|never) (\S+) (.+)$/.exec(rest);
  if (frequent) {
    return habitFrom(
      frequent[1],
      frequent[2] as MemoryHabitClaim["frequency"],
      frequent[3] ?? "",
      frequent[4] ?? "",
      base,
    );
  }
  const omitted = /^(\S+) (.+)$/.exec(rest);
  if (omitted) {
    const verbWord = omitted[1] ?? "";
    const activity = ACTIVITIES.find((a) => a.third === verbWord);
    if (activity) return habitFrom(undefined, "usual", verbWord, omitted[2] ?? "", base);
  }
  const plain = /^(.+?) (\S+) (.+)$/.exec(rest);
  if (plain) {
    const verbWord = plain[2] ?? "";
    const activity = ACTIVITIES.find((a) => a.base === verbWord || a.third === verbWord);
    if (!activity) return undefined;
    return habitFrom(plain[1], "usual", verbWord, plain[3] ?? "", base);
  }
  return undefined;
}

export interface PreparedMemoryClaim {
  claim?: MemoryClaim;
  invalidTemporal: boolean;
}

export function prepareMemoryClaim(text: string, assertedAt: string): PreparedMemoryClaim {
  if (!assertedAt || Number.isNaN(Date.parse(assertedAt))) return { invalidTemporal: false };
  let normalized = text.replace(/\s+/g, " ").trim().replace(/’/g, "'").toLowerCase();
  if (normalized.endsWith(".")) normalized = normalized.slice(0, -1).trim();
  if (!normalized) return { invalidTemporal: false };
  if (/["`]/.test(normalized) || /[;,]/.test(normalized)) return { invalidTemporal: false };
  if (/\bnot only\b/.test(normalized)) return { invalidTemporal: false };
  if (/\b(and|or|but)\b/.test(normalized)) return { invalidTemporal: false };
  if (/^(if|unless|when)\b/.test(normalized) || /\bif\b/.test(normalized)) {
    return { invalidTemporal: false };
  }

  let rest = normalized;
  let window: MemoryClaim["window"] = null;
  const range = /^(.*) from (\d{4}-\d{2}-\d{2}) until (\d{4}-\d{2}-\d{2})$/.exec(normalized);
  const asOf = range ? null : /^(.*) as of (\d{4}-\d{2}-\d{2})$/.exec(normalized);
  if (range) {
    const fromDate = range[2] ?? "";
    const untilDate = range[3] ?? "";
    if (!validDateString(fromDate) || !validDateString(untilDate) || !(fromDate < untilDate)) {
      return { invalidTemporal: true };
    }
    rest = (range[1] ?? "").trim();
    window = { from: `${fromDate}T00:00:00.000Z`, until: `${untilDate}T00:00:00.000Z` };
  } else if (asOf) {
    const date = asOf[2] ?? "";
    if (!validDateString(date)) return { invalidTemporal: true };
    rest = (asOf[1] ?? "").trim();
    window = { from: `${date}T00:00:00.000Z`, until: dayAfter(date) };
  } else if (/\d{4}-\d{2}-\d{2}/.test(normalized)) {
    return { invalidTemporal: true };
  }
  if (!rest) return { invalidTemporal: false };

  const base = { assertedAt, window };
  const claim =
    parseExplicitSlot(rest, base) ??
    parsePreference(rest, base) ??
    parsePlan(rest, base) ??
    parseHabit(rest, base);
  if (!claim) return { invalidTemporal: false };
  const parsed = memoryClaimSchema.safeParse(claim);
  return parsed.success
    ? { claim: parsed.data, invalidTemporal: false }
    : { invalidTemporal: false };
}

export function parseMemoryClaim(text: string, assertedAt: string): MemoryClaim | undefined {
  return prepareMemoryClaim(text, assertedAt).claim;
}

const WEEKDAY_PHRASE_TAIL =
  /\s+on (monday|tuesday|wednesday|thursday|friday|saturday|sunday)( (morning|afternoon|evening|night))?$/i;

export function parseMemoryClaimStrippingWeekday(
  text: string,
  assertedAt: string,
): MemoryClaim | undefined {
  const trimmed = text
    .trim()
    .replace(/\.\s*$/, "")
    .trimEnd();
  if (!WEEKDAY_PHRASE_TAIL.test(trimmed)) return undefined;
  return prepareMemoryClaim(trimmed.replace(WEEKDAY_PHRASE_TAIL, ""), assertedAt).claim;
}

export interface MemoryClaimInput {
  text: string;
  createdAt: string;
  claim?: MemoryClaim;
  status?: string;
}

export function memoryClaimsEqualExceptAsserted(left: MemoryClaim, right: MemoryClaim): boolean {
  return (
    left.kind === right.kind &&
    left.subject === right.subject &&
    left.predicate === right.predicate &&
    left.value === right.value &&
    left.context === right.context &&
    JSON.stringify(left.window) === JSON.stringify(right.window) &&
    (left.kind !== "preference" ||
      (right.kind === "preference" &&
        left.polarity === right.polarity &&
        left.slot === right.slot)) &&
    (left.kind !== "habit" || (right.kind === "habit" && left.frequency === right.frequency)) &&
    (left.kind !== "plan" || (right.kind === "plan" && left.state === right.state))
  );
}

export function effectiveMemoryClaim(input: MemoryClaimInput): PreparedMemoryClaim {
  const derived = prepareMemoryClaim(input.text, input.createdAt);
  if (derived.claim) {
    if (input.claim && memoryClaimsEqualExceptAsserted(input.claim, derived.claim)) {
      return { claim: input.claim, invalidTemporal: false };
    }
    return derived;
  }
  return { invalidTemporal: derived.invalidTemporal };
}

const PLAN_TRANSITIONS: Record<MemoryPlanClaim["state"], ReadonlySet<MemoryPlanClaim["state"]>> = {
  planned: new Set(["done", "cancelled", "superseded"]),
  done: new Set(["superseded"]),
  cancelled: new Set(["superseded"]),
  superseded: new Set(),
};

export function findPlanTransitionTargets<T extends MemoryClaimInput>(
  entries: readonly T[],
  next: MemoryClaim,
): T[] {
  if (next.kind !== "plan" || next.window !== null) return [];
  const targets: T[] = [];
  for (const entry of entries) {
    if (entry.status !== undefined && entry.status !== "active") continue;
    const effective =
      effectiveMemoryClaim(entry).claim ??
      parseMemoryClaimStrippingWeekday(entry.text, entry.createdAt);
    if (effective?.kind !== "plan" || effective?.window !== null) continue;
    if (
      effective.subject !== next.subject ||
      effective.predicate !== next.predicate ||
      effective.value !== next.value ||
      effective.context !== next.context
    ) {
      continue;
    }
    if (!PLAN_TRANSITIONS[effective.state].has(next.state)) continue;
    targets.push(entry);
  }
  return targets;
}

export function windowsOverlap(
  left: NonNullable<MemoryClaim["window"]>,
  right: NonNullable<MemoryClaim["window"]>,
): boolean {
  return left.from < right.until && right.from < left.until;
}

export function claimTimeComparable(left: MemoryClaim, right: MemoryClaim): boolean {
  if (left.window && right.window) return windowsOverlap(left.window, right.window);
  const windowed = left.window ?? right.window;
  const other = left.window ? right : left;
  if (windowed) return other.assertedAt >= windowed.from && other.assertedAt < windowed.until;
  return true;
}
