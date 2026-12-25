import { diffLines, diffWords } from "../lib/textDiff";

export function TextDiff({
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
}
