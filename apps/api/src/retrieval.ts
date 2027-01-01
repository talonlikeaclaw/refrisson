// Shared retrieval helpers for memory and note tools.
// Function words and common question verbs carry no retrieval signal.
// Without this filter, every long note matches prompts on tokens like "the" or "what".

const STOPWORDS = new Set([
  "a",
  "about",
  "above",
  "after",
  "again",
  "against",
  "all",
  "also",
  "am",
  "an",
  "and",
  "another",
  "any",
  "anything",
  "are",
  "as",
  "ask",
  "asked",
  "asks",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "but",
  "by",
  "can",
  "cannot",
  "could",
  "detail",
  "details",
  "did",
  "do",
  "does",
  "doing",
  "done",
  "down",
  "during",
  "each",
  "either",
  "else",
  "every",
  "few",
  "find",
  "finds",
  "for",
  "found",
  "from",
  "get",
  "gets",
  "go",
  "goes",
  "going",
  "got",
  "had",
  "has",
  "have",
  "he",
  "hello",
  "her",
  "here",
  "hers",
  "hey",
  "hi",
  "him",
  "his",
  "how",
  "i",
  "if",
  "in",
  "info",
  "information",
  "into",
  "is",
  "it",
  "its",
  "just",
  "keep",
  "kept",
  "knew",
  "know",
  "knows",
  "like",
  "liked",
  "likes",
  "look",
  "looking",
  "looks",
  "made",
  "make",
  "makes",
  "many",
  "may",
  "maybe",
  "me",
  "memories",
  "memory",
  "might",
  "mine",
  "more",
  "most",
  "much",
  "must",
  "my",
  "need",
  "needed",
  "needs",
  "neither",
  "never",
  "no",
  "none",
  "nor",
  "not",
  "note",
  "notes",
  "nothing",
  "of",
  "off",
  "ok",
  "okay",
  "on",
  "once",
  "one",
  "only",
  "or",
  "other",
  "our",
  "ours",
  "out",
  "over",
  "own",
  "perhaps",
  "please",
  "really",
  "remember",
  "remembered",
  "remembers",
  "right",
  "said",
  "same",
  "save",
  "saved",
  "saves",
  "saw",
  "say",
  "says",
  "see",
  "seen",
  "shall",
  "she",
  "should",
  "show",
  "showed",
  "shows",
  "so",
  "some",
  "something",
  "still",
  "store",
  "stored",
  "stores",
  "stuff",
  "such",
  "tell",
  "tells",
  "than",
  "thank",
  "thanks",
  "that",
  "the",
  "their",
  "theirs",
  "them",
  "then",
  "there",
  "these",
  "they",
  "thing",
  "things",
  "think",
  "thinks",
  "this",
  "those",
  "thought",
  "through",
  "to",
  "told",
  "too",
  "under",
  "up",
  "us",
  "use",
  "used",
  "uses",
  "very",
  "want",
  "wanted",
  "wants",
  "was",
  "way",
  "ways",
  "we",
  "well",
  "went",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "without",
  "would",
  "yeah",
  "yes",
  "you",
  "your",
  "yours",
]);

const WORD_PATTERN = /[\p{L}\p{N}]+/gu;

// Light plural and -ies normalization keeps "bins" matched to "bin" without a stemmer dependency.
function stemToken(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith("s") && !/(?:ss|us|is)$/.test(token)) {
    return token.slice(0, -1);
  }
  return token;
}

export function tokenizeText(text: string): string[] {
  return (text.toLowerCase().match(WORD_PATTERN) ?? []).map(stemToken);
}

export function queryTokens(query: string): string[] {
  const tokens = new Set<string>();
  for (const raw of query.toLowerCase().match(WORD_PATTERN) ?? []) {
    if (STOPWORDS.has(raw)) continue;
    const token = stemToken(raw);
    if (token.length === 0 || STOPWORDS.has(token)) continue;
    tokens.add(token);
  }
  return [...tokens];
}

// A token identifies a document when it is rare in the collection.
export function isDistinctiveToken(documentFrequency: number, totalDocuments: number): boolean {
  if (documentFrequency <= 0 || totalDocuments <= 0) return false;
  const rareLimit = Math.max(1, Math.floor(totalDocuments / 3));
  const appearsAtMostHalf = totalDocuments <= 2 || documentFrequency * 2 <= totalDocuments;
  return documentFrequency <= rareLimit && appearsAtMostHalf;
}

/**
 * Strict UTC date/date-time parser for tool date filters. Rejects impossible
 * calendar dates (for example 2027-02-30) instead of rolling them over.
 */
export function parseSearchDate(value: string | undefined): number | null | "invalid" {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return "invalid";
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return "invalid";
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return "invalid";
    }
    return date.getTime();
  }
  const dateTime = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(
    trimmed,
  );
  if (!dateTime) return "invalid";
  const year = Number(dateTime[1]);
  const month = Number(dateTime[2]);
  const day = Number(dateTime[3]);
  const hour = Number(dateTime[4]);
  const minute = Number(dateTime[5]);
  const second = Number(dateTime[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return "invalid";
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "invalid";
  }
  return (
    date.getTime() +
    hour * 3_600_000 +
    minute * 60_000 +
    second * 1000 +
    Number((dateTime[7] ?? "0").padEnd(3, "0"))
  );
}
