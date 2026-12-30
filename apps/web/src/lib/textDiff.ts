// biome-ignore-all lint/style/noNonNullAssertion: LCS table indexes are bounds-checked by construction.

export type DiffSegmentType = "same" | "add" | "remove";

export interface DiffSegment {
  type: DiffSegmentType;
  value: string;
}

export interface DiffLine {
  type: DiffSegmentType | "gap";
  value: string;
}

const MAX_INPUT_CODE_UNITS = 40_000;
const MAX_TOKENS = 2_000;
const MAX_LCS_CELLS = 250_000;

function appendSegment(segments: DiffSegment[], type: DiffSegmentType, value: string): void {
  if (!value) return;
  const last = segments[segments.length - 1];
  if (last && last.type === type) {
    last.value += value;
  } else {
    segments.push({ type, value });
  }
}

function lcsSegments<T>(
  before: readonly T[],
  after: readonly T[],
  equals: (left: T, right: T) => boolean = (left, right) => left === right,
): Array<{ type: DiffSegmentType; value: T }> | null {
  let prefix = 0;
  while (
    prefix < before.length &&
    prefix < after.length &&
    equals(before[prefix]!, after[prefix]!)
  ) {
    prefix += 1;
  }
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (
    beforeEnd > prefix &&
    afterEnd > prefix &&
    equals(before[beforeEnd - 1]!, after[afterEnd - 1]!)
  ) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  const rows = beforeEnd - prefix;
  const columns = afterEnd - prefix;
  if (rows > 0 && columns > 0 && (rows + 1) * (columns + 1) > MAX_LCS_CELLS) return null;
  const beforeSlice = before.slice(prefix, beforeEnd);
  const afterSlice = after.slice(prefix, afterEnd);
  const table: Uint32Array[] | null =
    rows === 0 || columns === 0
      ? null
      : Array.from({ length: rows + 1 }, () => new Uint32Array(columns + 1));
  if (table) {
    for (let row = rows - 1; row >= 0; row -= 1) {
      for (let column = columns - 1; column >= 0; column -= 1) {
        table[row]![column] = equals(beforeSlice[row]!, afterSlice[column]!)
          ? table[row + 1]![column + 1]! + 1
          : Math.max(table[row + 1]![column]!, table[row]![column + 1]!);
      }
    }
  }
  const result: Array<{ type: DiffSegmentType; value: T }> = [];
  for (let index = 0; index < prefix; index += 1) {
    result.push({ type: "same", value: before[index]! });
  }
  let row = 0;
  let column = 0;
  while (table && row < rows && column < columns) {
    if (equals(beforeSlice[row]!, afterSlice[column]!)) {
      result.push({ type: "same", value: beforeSlice[row]! });
      row += 1;
      column += 1;
    } else if (table[row + 1]![column]! >= table[row]![column + 1]!) {
      result.push({ type: "remove", value: beforeSlice[row]! });
      row += 1;
    } else {
      result.push({ type: "add", value: afterSlice[column]! });
      column += 1;
    }
  }
  while (row < rows) {
    result.push({ type: "remove", value: beforeSlice[row]! });
    row += 1;
  }
  while (column < columns) {
    result.push({ type: "add", value: afterSlice[column]! });
    column += 1;
  }
  for (let index = beforeEnd; index < before.length; index += 1) {
    result.push({ type: "same", value: before[index]! });
  }
  return result;
}

function splitWords(value: string): string[] {
  return value.match(/\s+|[^\s]+/g) ?? [];
}

export function diffWords(before: string, after: string): DiffSegment[] | null {
  if (before === after) return [{ type: "same", value: before }];
  if (before.length + after.length > MAX_INPUT_CODE_UNITS) return null;
  const beforeTokens = splitWords(before);
  const afterTokens = splitWords(after);
  if (beforeTokens.length + afterTokens.length > MAX_TOKENS) return null;
  const raw = lcsSegments(beforeTokens, afterTokens);
  if (raw === null) return null;
  const segments: DiffSegment[] = [];
  for (const segment of raw) {
    appendSegment(segments, segment.type, segment.value);
  }
  return segments;
}

export function diffLines(before: string, after: string): DiffLine[] | null {
  if (before === after) return [];
  if (before.length + after.length > MAX_INPUT_CODE_UNITS) return null;
  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");
  if (beforeLines.length + afterLines.length > MAX_TOKENS) return null;
  const rows = lcsSegments(beforeLines, afterLines);
  if (rows === null) return null;
  const keep = new Set<number>();
  const context = 2;
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index]?.type === "same") continue;
    for (
      let nearby = Math.max(0, index - context);
      nearby <= Math.min(rows.length - 1, index + context);
      nearby += 1
    ) {
      keep.add(nearby);
    }
  }
  if (keep.size === 0) return [];
  const result: DiffLine[] = [];
  let previous = -1;
  for (let index = 0; index < rows.length; index += 1) {
    if (!keep.has(index)) continue;
    if (index > previous + 1) result.push({ type: "gap", value: "…" });
    const row = rows[index]!;
    result.push({ type: row.type, value: row.value });
    previous = index;
  }
  return result;
}
