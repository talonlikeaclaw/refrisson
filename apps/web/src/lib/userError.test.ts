import { afterEach, describe, expect, it, vi } from "vitest";
import { isNetworkFailure, userErrorMessage } from "./userError";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("userErrorMessage", () => {
  it("normalizes browser network failures", () => {
    vi.stubGlobal("navigator", { onLine: true });
    expect(userErrorMessage(new TypeError("Failed to fetch"), "Could not load invites.")).toBe(
      "Could not connect. Check your connection and try again.",
    );
    expect(isNetworkFailure(new Error("NetworkError when attempting to fetch resource."))).toBe(
      true,
    );
  });

  it("uses offline copy when the browser is offline", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(userErrorMessage(new TypeError("Load failed"), "Could not load invites.")).toBe(
      "You are offline. Reconnect and try again.",
    );
  });

  it("keeps user-correctable API validation messages", () => {
    const validation = Object.assign(new Error("Enter a valid email address."), { status: 400 });
    expect(userErrorMessage(validation, "Could not create invite.")).toBe(
      "Enter a valid email address.",
    );
    const rateLimited = Object.assign(new Error("Too many attempts. Try again later."), {
      status: 429,
    });
    expect(userErrorMessage(rateLimited, "Could not sign in.")).toBe(
      "Too many attempts. Try again later.",
    );
  });

  it("replaces generic and server errors with retry copy", () => {
    const generic = Object.assign(new Error("The request failed."), { status: 500 });
    expect(userErrorMessage(generic, "Could not save.")).toBe(
      "Refrisson could not complete that request. Try again.",
    );
    expect(userErrorMessage(new Error(""), "Could not load settings.")).toBe(
      "Could not load settings.",
    );
    const unauthorized = Object.assign(new Error("Unauthorized"), { status: 401 });
    expect(userErrorMessage(unauthorized, "Could not load.")).toBe("Sign in to continue.");
  });
});
