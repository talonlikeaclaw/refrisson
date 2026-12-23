import { describe, expect, it } from "vitest";
import { type ActiveTurn, createTurnRegistry } from "./turns.js";

function fakeTurn(stopLog: string[], name: string): ActiveTurn {
  const { promise: done, resolve } = Promise.withResolvers<void>();
  return {
    assistantMessageId: name,
    stop: async () => {
      stopLog.push(name);
      resolve();
    },
    done,
  };
}

describe("turn registry", () => {
  it("aborts only turns owned by the requested account", async () => {
    const registry = createTurnRegistry();
    const stopped: string[] = [];
    registry.set("owner", "conversation-a", fakeTurn(stopped, "owner-turn"));
    registry.set("other", "conversation-b", fakeTurn(stopped, "other-turn"));

    await registry.abortUser("owner");

    expect(stopped).toEqual(["owner-turn"]);
    expect(registry.has("owner", "conversation-a")).toBe(false);
    expect(registry.has("other", "conversation-b")).toBe(true);
  });
});
