import { describe, expect, it } from "vitest";
import { ProposalClaimGate } from "./proposal-claim-gate.js";

function makeGate() {
  return new ProposalClaimGate({
    incognito: false,
    verifyPending: () => null,
    pendingCount: () => 0,
  });
}

function observeEmptyResurface(gate: ProposalClaimGate) {
  gate.observeToolOutcome({
    toolName: "pending_proposals_list",
    isError: false,
    details: { resurface: true, count: 0, items: [] },
  });
}

describe("ProposalClaimGate empty resurface", () => {
  it("preserves an unrelated answer instead of replacing the whole reply", () => {
    const gate = makeGate();
    observeEmptyResurface(gate);
    gate.pushDelta("The fence paint is sage green.");
    gate.finish();
    expect(gate.emittedText()).toBe("The fence paint is sage green.");
  });

  it("still suppresses an unverified proposal claim to the canonical sentence", () => {
    const gate = makeGate();
    observeEmptyResurface(gate);
    gate.pushDelta("There are two pending notes waiting for review.");
    gate.finish();
    expect(gate.emittedText()).toBe("There are no pending proposals.");
  });

  it("falls back to the canonical sentence when the model says nothing", () => {
    const gate = makeGate();
    observeEmptyResurface(gate);
    gate.finish();
    expect(gate.emittedText()).toBe("There are no pending proposals.");
  });

  it("keeps unrelated sentences around a suppressed claim clause", () => {
    const gate = makeGate();
    observeEmptyResurface(gate);
    gate.pushDelta("Your fence is painted. There are two pending notes waiting for review.");
    gate.finish();
    expect(gate.emittedText()).toContain("Your fence is painted.");
    expect(gate.emittedText()).toContain("There are no pending proposals.");
    expect(gate.emittedText()).not.toContain("two pending notes");
  });

  it("passes unrelated text through without any resurface", () => {
    const gate = makeGate();
    gate.pushDelta("The fence paint is sage green.");
    gate.finish();
    expect(gate.emittedText()).toBe("The fence paint is sage green.");
  });
});

describe("ProposalClaimGate capability descriptions", () => {
  it("passes tool-capability descriptions mentioning proposals, notes, and saved memories", () => {
    const text = [
      "I can work with notes, memories, and pending proposals.",
      "- Search, read, and list your saved notes and memories.",
      "- Propose creating, updating, deleting, or merging saved memories for your review.",
      "- Propose creating, updating, or deleting notes, and capture a webpage into your Notes Inbox.",
      "I check pending proposals before proposing to avoid duplicates.",
      "I do not run commands or touch local files. Proposals are never applied without your review.",
      "Proposals are saved for your review.",
      "Notes waiting for review appear in the Proposals tab.",
      "Proposals wait for your confirmation before anything changes.",
    ].join("\n");
    expect(feedTiny(makeGate(), text)).toBe(text);
  });

  it("still suppresses predicated unverified claims", () => {
    for (const claim of [
      "There are two pending notes waiting for review.",
      "There are 3 notes waiting for review in the queue.",
      "I have proposed that memory.",
      "I've saved your note as a proposal.",
      "A note is kept.",
      "Your proposal is pending review.",
      "You have a pending note proposal.",
      "Pending proposals are waiting for you.",
      "I created a pending note proposal.",
      "I proposed a note update for you.",
      "I saved that note as a proposal.",
    ]) {
      const gate = makeGate();
      expect([...gate.pushDelta(claim), ...gate.finish()].join(""), claim).toBe(
        "There are no pending proposals.",
      );
    }
  });
});

function feedTiny(gate: ProposalClaimGate, text: string): string {
  const outputs: string[] = [];
  for (const ch of text) outputs.push(...gate.pushDelta(ch));
  outputs.push(...gate.finish());
  return outputs.join("");
}

function makeProofGate(incognito = false) {
  const entries = new Map<string, { kind: "memory" | "note"; id: string; action: string }>();
  const gate = new ProposalClaimGate({
    incognito,
    verifyPending: (kind, id) => {
      const entry = entries.get(`${kind}:${id}`);
      if (!entry) return null;
      return { ...entry, reviewPath: `/proposals?kind=${kind}&id=${id}` };
    },
    pendingCount: () => entries.size,
  });
  return { gate, entries };
}

describe("ProposalClaimGate checkpoint partitions", () => {
  it("emits ordinary note prose and table fragments unchanged in tiny deltas", () => {
    const prose = "A note about the fence paint is sage green. And more follows here.";
    expect(feedTiny(makeGate(), prose)).toBe(prose);
    const table =
      "| Item | State |\n| --- | --- |\n| note colour | sage green |\n| fence | dry |\n";
    expect(feedTiny(makeGate(), table)).toBe(table);
  });

  it("verifies a real claim split across deltas when proof arrives during the wait", () => {
    const { gate, entries } = makeProofGate();
    const outputs: string[] = [];
    outputs.push(...gate.pushDelta("There are two pending"));
    entries.set("note:note-1", { kind: "note", id: "note-1", action: "create" });
    gate.addProof({ kind: "note", id: "note-1", action: "create", reviewPath: "/unused" });
    for (const ch of " notes waiting for review.") outputs.push(...gate.pushDelta(ch));
    outputs.push(...gate.finish());
    expect(outputs.join("")).toBe(
      "Note proposal ready. [Open in Proposals](/proposals?kind=note&id=note-1)",
    );
  });

  it("suppresses when proof is withdrawn during the wait, and in incognito", () => {
    const { gate, entries } = makeProofGate();
    entries.set("note:note-1", { kind: "note", id: "note-1", action: "create" });
    gate.addProof({ kind: "note", id: "note-1", action: "create", reviewPath: "/unused" });
    gate.pushDelta("There are two pending");
    entries.delete("note:note-1");
    gate.removeProof("note", "note-1");
    const rest: string[] = [];
    for (const ch of " notes waiting for review.") rest.push(...gate.pushDelta(ch));
    rest.push(...gate.finish());
    expect(rest.join("")).toBe("There are no pending proposals.");
    expect(
      feedTiny(makeProofGate(true).gate, "There are two pending notes waiting for review."),
    ).toBe("Proposals are unavailable in incognito.");
  });

  it("releases a trigger invalidated by a word character at the frontier", () => {
    const gate = makeGate();
    const outputs: string[] = [];
    outputs.push(...gate.pushDelta("A pending"));
    outputs.push(...gate.pushDelta("x paint is sage green."));
    outputs.push(...gate.finish());
    expect(outputs.join("")).toBe("A pendingx paint is sage green.");
    const confirmed = "Please confirm";
    const gate2 = makeGate();
    const out2: string[] = [];
    out2.push(...gate2.pushDelta(confirmed));
    out2.push(...gate2.pushDelta("ed the plan. Done."));
    out2.push(...gate2.finish());
    expect(out2.join("")).toBe("Please confirmed the plan. Done.");
  });

  it("re-evaluates quoted and fenced triggers after delimiters close", () => {
    const quoted = '"note is pending" she said about it.';
    // Tiny partitions emit the opening quote before the checkpoint, matching legacy partition behavior.
    expect(feedTiny(makeGate(), quoted)).toBe('"There are no pending proposals.');
    const chunked = makeGate();
    const chunkedOut: string[] = [];
    chunkedOut.push(...chunked.pushDelta('"note is pending'));
    for (const ch of '" she said about it.') chunkedOut.push(...chunked.pushDelta(ch));
    chunkedOut.push(...chunked.finish());
    expect(chunkedOut.join("")).toBe(quoted);
    const fenced = "```\nnote pending\n```\nDone here.";
    expect(feedTiny(makeGate(), fenced)).toBe(
      "```\nThere are no pending proposals.```\nDone here.",
    );
    const whole = makeGate();
    expect([...whole.pushDelta(fenced), ...whole.finish()].join("")).toBe(fenced);
  });

  it("treats period+space as a boundary but splits of decimals are not", () => {
    const decimal = "A note value is 3.14 metres long.";
    expect(feedTiny(makeGate(), decimal)).toBe(decimal);
    const gate = makeGate();
    const outputs: string[] = [];
    outputs.push(...gate.pushDelta("A note is kept"));
    outputs.push(...gate.pushDelta("."));
    // "." at fragment end has no successor yet in the full text either; next delta decides.
    outputs.push(...gate.pushDelta(" Following sentence here."));
    outputs.push(...gate.finish());
    expect(outputs.join("")).toBe("There are no pending proposals. Following sentence here.");
  });

  it("discard releases the waiting clause without touching emitted text", () => {
    const gate = makeGate();
    gate.pushDelta("There are two pending notes");
    gate.discard();
    gate.pushDelta("The fence is sage.");
    gate.finish();
    expect(gate.emittedText()).toBe("The fence is sage.");
    expect(gate.rawText()).toBe("There are two pending notesThe fence is sage.");
  });

  it("suppresses a final claim with no punctuation", () => {
    expect(feedTiny(makeGate(), "There are two pending notes waiting for review")).toBe(
      "There are no pending proposals.",
    );
  });
});

describe("ProposalClaimGate auto-approval hold", () => {
  function makeHoldGate() {
    return new ProposalClaimGate({
      incognito: false,
      holdClaims: true,
      verifyPending: (kind, id) => ({
        kind,
        id,
        action: "create",
        reviewPath: `/proposals?kind=${kind}&id=${id}`,
      }),
      pendingCount: () => 1,
    });
  }

  it("withholds claim text until classification and replaces it with a receipt", () => {
    const gate = makeHoldGate();
    gate.addProof({
      kind: "memory",
      id: "m1",
      action: "create",
      reviewPath: "/proposals?kind=memory&id=m1",
    });
    const streamed = gate
      .pushDelta("Done. I saved that memory as a pending proposal for review.")
      .join("");
    expect(streamed).not.toContain("/proposals?kind=memory&id=m1");
    expect(streamed).not.toContain("saved that memory as a pending proposal");
    gate.markAutoAccepted("memory", "m1");
    const released = [...gate.releaseHeldClaims(), ...gate.finish()].join("");
    expect(released).not.toContain("/proposals?kind=memory&id=m1");
    expect(gate.emittedText()).toContain("Done. ");
    expect(gate.emittedText()).toContain("Automatically saved a memory.");
    expect(gate.emittedText()).not.toContain("Pending memory proposal");
  });

  it("releases the normal pending claim text when nothing was auto-accepted", () => {
    const gate = makeHoldGate();
    gate.addProof({
      kind: "memory",
      id: "m1",
      action: "create",
      reviewPath: "/proposals?kind=memory&id=m1",
    });
    gate.pushDelta("I saved that memory as a pending proposal for review.");
    gate.releaseHeldClaims();
    gate.finish();
    expect(gate.emittedText()).toContain("/proposals?kind=memory&id=m1");
    expect(gate.emittedText()).not.toContain("Automatically saved");
  });

  it("holds a claim emitted before the proof exists", () => {
    const gate = makeHoldGate();
    const streamed = gate
      .pushDelta("I saved that memory as a pending proposal for review.")
      .join("");
    expect(streamed).not.toContain("saved that memory");
    gate.addProof({
      kind: "memory",
      id: "m1",
      action: "create",
      reviewPath: "/proposals?kind=memory&id=m1",
    });
    gate.markAutoAccepted("memory", "m1");
    gate.releaseHeldClaims();
    gate.finish();
    expect(gate.emittedText()).toContain("Automatically saved a memory.");
    expect(gate.emittedText()).not.toContain("/proposals?kind=memory&id=m1");
  });

  it("removes raw review links and unsaved wording after automatic approval", () => {
    const gate = makeHoldGate();
    gate.addProof({
      kind: "note",
      id: "note-1",
      action: "create",
      reviewPath: "/proposals?kind=note&id=note-1",
    });
    const streamed = gate
      .pushDelta("Review it here: /proposals?kind=note&id=note-1. It is not saved yet.")
      .join("");
    expect(streamed).not.toContain("/proposals?kind=note&id=note-1");
    gate.markAutoAccepted("note", "note-1");
    const released = [...gate.releaseHeldClaims(), ...gate.finish()].join("");
    expect(released).not.toContain("/proposals?kind=note&id=note-1");
    expect(released).not.toContain("not saved yet");
    expect(gate.emittedText()).toBe("Automatically saved a note.");
  });

  it("keeps unrelated prose after an auto-accepted proposal", () => {
    const gate = makeHoldGate();
    gate.addProof({
      kind: "note",
      id: "note-1",
      action: "create",
      reviewPath: "/proposals?kind=note&id=note-1",
    });
    gate
      .pushDelta(
        "Review it here: /proposals?kind=note&id=note-1. It is not saved yet.\nReview that recipe later. Open this note for details.",
      )
      .join("");
    gate.markAutoAccepted("note", "note-1");
    gate.releaseHeldClaims();
    gate.finish();
    expect(gate.emittedText()).toContain("Automatically saved a note.");
    expect(gate.emittedText()).toContain("Review that recipe later.");
    expect(gate.emittedText()).toContain("Open this note for details.");
    expect(gate.emittedText()).not.toContain("/proposals?");
    expect(gate.emittedText()).not.toContain("not saved yet");
  });

  it("streams non-claim prose mentioning notes before any proof", () => {
    const gate = makeHoldGate();
    const streamed = gate.pushDelta("Here are your notes on the fence.").join("");
    expect(streamed).toContain("Here are your notes on the fence.");
  });
});
