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
