import { memo } from "react";
import { diffLines, diffWords } from "../lib/textDiff";

const PREVIEW_LIMIT = 4_000;

function preview(value: string): string {
  return value.length > PREVIEW_LIMIT ? `${value.slice(0, PREVIEW_LIMIT)}…` : value;
}

function LargeFallback({ before, after, label }: { before: string; after: string; label: string }) {
  return (
    <section className="text-diff text-diff--fallback" aria-label={label}>
      <p>Inline diff unavailable for large changes.</p>
      <div>
        <h4>Before</h4>
        <pre style={{ whiteSpace: "pre-wrap" }}>{preview(before)}</pre>
      </div>
      <div>
        <h4>After</h4>
        <pre style={{ whiteSpace: "pre-wrap" }}>{preview(after)}</pre>
      </div>
    </section>
  );
}

export const TextDiff = memo(function TextDiff({
  before,
  after,
  mode = "words",
  label = "Changes",
}: {
  before: string;
  after: string;
  mode?: "words" | "lines";
  label?: string;
}) {
  if (before === after) return null;
  if (mode === "lines") {
    const rows = diffLines(before, after);
    if (rows === null) return <LargeFallback before={before} after={after} label={label} />;
    if (rows.length === 0) return null;
    let cursor = 0;
    const keyedRows = rows.map((row) => {
      const key = `${row.type}-${cursor}`;
      cursor += row.value.length + 1;
      return { key, row };
    });
    return (
      <section className="text-diff text-diff--lines" aria-label={label}>
        {keyedRows.map(({ key, row }) => (
          <div key={key} className={`text-diff__line text-diff__line--${row.type}`}>
            <span className="text-diff__marker" aria-hidden="true">
              {row.type === "add"
                ? "+"
                : row.type === "remove"
                  ? "-"
                  : row.type === "gap"
                    ? "…"
                    : " "}
            </span>
            <span className="text-diff__text">{row.value}</span>
          </div>
        ))}
      </section>
    );
  }
  const segments = diffWords(before, after);
  if (segments === null) return <LargeFallback before={before} after={after} label={label} />;
  if (!segments.some((segment) => segment.type !== "same")) return null;
  let cursor = 0;
  const keyedSegments = segments.map((segment) => {
    const key = `${segment.type}-${cursor}`;
    cursor += segment.value.length;
    return { key, segment };
  });
  return (
    <section className="text-diff text-diff--words" aria-label={label}>
      {keyedSegments.map(({ key, segment }) =>
        segment.type === "same" ? (
          <span key={key}>{segment.value}</span>
        ) : segment.type === "add" ? (
          <ins key={key}>{segment.value}</ins>
        ) : (
          <del key={key}>{segment.value}</del>
        ),
      )}
    </section>
  );
});
