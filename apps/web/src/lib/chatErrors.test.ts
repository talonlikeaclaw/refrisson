import { afterEach, describe, expect, it, vi } from "vitest";
import { chatErrorFromCause, messageFromCause } from "./chatErrors";
import { ApiError } from "./conversationApi";

describe("messageFromCause", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps ApiError server validation messages and code", () => {
    const cause = new ApiError("Title must be 200 characters or fewer.", 400, "INVALID_TITLE");
    expect(messageFromCause(cause, "Could not rename this conversation.")).toBe(
      "Title must be 200 characters or fewer.",
    );
    expect(chatErrorFromCause(cause, "Could not rename this conversation.")).toEqual({
      message: "Title must be 200 characters or fewer.",
      code: "INVALID_TITLE",
    });
  });

  it("hides raw fetch failures and other runtime error messages", () => {
    vi.stubGlobal("navigator", { onLine: true });
    expect(
      messageFromCause(new TypeError("Failed to fetch"), "Could not load conversations."),
    ).toBe("Could not reach the server. Try again.");
    expect(messageFromCause(new Error("Unexpected token <"), "Could not load conversations.")).toBe(
      "Could not load conversations.",
    );
    expect(messageFromCause("not an error", "Could not load conversations.")).toBe(
      "Could not load conversations.",
    );
  });

  it("uses an offline message when the browser reports offline", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(
      messageFromCause(new TypeError("Failed to fetch"), "Could not load conversations."),
    ).toBe("You are offline. Check your connection and try again.");
  });

  it("normalizes aborts", () => {
    vi.stubGlobal("navigator", { onLine: true });
    expect(
      messageFromCause(new DOMException("Aborted", "AbortError"), "Could not load conversations."),
    ).toBe("The request was canceled. Try again.");
    expect(chatErrorFromCause(new Error("boom"), "Could not load conversations.")).toEqual({
      message: "Could not load conversations.",
      code: undefined,
    });
  });
});
