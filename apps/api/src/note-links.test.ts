import { describe, expect, it } from "vitest";
import {
  buildNoteTitleIndex,
  extractNoteLinks,
  findNoteBacklinks,
  findRelatedNotes,
  type LinkableNote,
  normalizeNoteTitle,
} from "./note-links.js";

function note(overrides: Partial<LinkableNote> & Pick<LinkableNote, "id" | "title">): LinkableNote {
  return {
    tags: [],
    status: "active",
    body: "",
    updatedAt: "2026-12-19T12:00:00.000Z",
    ...overrides,
  };
}

describe("note link extraction", () => {
  it("resolves unique titles and reports missing and ambiguous links", () => {
    const notes = [
      note({ id: "release", title: "RC4 release" }),
      note({ id: "dup-1", title: "Roadmap" }),
      note({ id: "dup-2", title: "roadmap" }),
      note({ id: "arch", title: "Old plan", status: "archived" }),
    ];
    const index = buildNoteTitleIndex(notes);
    const body = [
      "See [[RC4 release]] and [[rc4  RELEASE]] plus [[Missing thing]] and [[Roadmap]].",
      "Archived target [[Old plan]] still resolves.",
      "In code `[[RC4 release]]` and escaped \\[[RC4 release]] are ignored.",
      "```\n[[Missing thing]]\n```",
      "A normal [link](https://example.com) is not a note link.",
    ].join("\n");
    const links = extractNoteLinks(body, index);
    expect(links.map((link) => [link.title, link.target?.id ?? null, link.issue])).toEqual([
      ["RC4 release", "release", null],
      ["rc4  RELEASE", "release", null],
      ["Missing thing", null, "missing"],
      ["Roadmap", null, "ambiguous"],
      ["Old plan", "arch", null],
    ]);
    for (const link of links) {
      expect(body.slice(link.start, link.end)).toBe(`[[${link.title}]]`);
    }
  });

  it("round-trips titles with escaped punctuation and enforces decoded length", () => {
    const tricky = "Release [draft] *final*_v2 ~soon `beta`";
    const longTitle = "x".repeat(201);
    const notes = [note({ id: "tricky", title: tricky }), note({ id: "long", title: longTitle })];
    const index = buildNoteTitleIndex(notes);
    const escapeTitle = (value: string) =>
      value.replace(/([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "\\$1");
    const body = `See [[${escapeTitle(tricky)}]] and [[${escapeTitle(longTitle)}]].`;
    const links = extractNoteLinks(body, index);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ title: tricky, target: { id: "tricky", title: tricky } });
    expect(body.slice(links[0]?.start, links[0]?.end)).toBe(`[[${escapeTitle(tricky)}]]`);
  });

  it("does not resolve titles across accounts because callers pass one account's notes", () => {
    const index = buildNoteTitleIndex([note({ id: "mine", title: "Shared title" })]);
    expect(extractNoteLinks("[[Shared title]]", index)[0]?.target?.id).toBe("mine");
    expect(normalizeNoteTitle("  RC4   Release ")).toBe("rc4 release");
  });

  it("finds backlinks deduplicated and sorted, excluding self-links", () => {
    const notes = [
      note({ id: "target", title: "Target note", body: "Self [[Target note]]" }),
      note({ id: "b", title: "Beta", body: "See [[Target note]] and again [[target note]]." }),
      note({ id: "a", title: "Alpha", body: "Link [[Target note]].", status: "archived" }),
      note({ id: "c", title: "Gamma", body: "No links here." }),
    ];
    expect(findNoteBacklinks(notes, "target")).toEqual([
      { id: "a", title: "Alpha" },
      { id: "b", title: "Beta" },
    ]);
  });

  it("suggests related notes by shared tags then distinctive overlap, up to three", () => {
    const notes = [
      note({
        id: "release",
        title: "RC4 release",
        tags: ["release", "notes"],
        body: "Shipping the release build on Friday afternoon.",
      }),
      note({
        id: "roadmap",
        title: "RC4 roadmap",
        tags: ["release"],
        body: "Milestones for the release build.",
        updatedAt: "2026-12-20T12:00:00.000Z",
      }),
      note({
        id: "garden",
        title: "Garden rota",
        tags: ["garden"],
        body: "Watering the greenhouse plants weekly.",
      }),
      note({
        id: "release-again",
        title: "Release again",
        tags: ["release"],
        body: "Another release build note entirely distinct words here.",
        updatedAt: "2026-12-18T12:00:00.000Z",
      }),
    ];
    const related = findRelatedNotes({
      notes,
      title: "Release checklist",
      tags: ["Release"],
      body: "Checklist for shipping the release build on Friday.",
    });
    expect(related.map((entry) => entry.id)).toEqual(["release", "roadmap", "release-again"]);
    expect(related[0]).toMatchObject({ reason: "shared-tags", tags: ["release"], linkable: true });
    expect(related.some((entry) => entry.id === "garden")).toBe(false);
  });
});
