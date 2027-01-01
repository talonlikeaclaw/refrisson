import { expect, type Page, test } from "@playwright/test";
import {
  addMockConversation,
  completeMockPendingStream,
  createMockApiState,
  installMockApi,
  type MockMessage,
} from "./mockApi";

function notifications(page: Page) {
  return page.getByRole("region", { name: "Notifications" });
}

async function showSettingsSection(page: Page, label: string): Promise<void> {
  await page.locator(".settings-section-tabs").getByText(label, { exact: true }).click();
  await expect(
    page.locator(".settings-section__head").getByRole("heading", { name: label, exact: true }),
  ).toBeVisible();
}

async function chooseOption(page: Page, label: string, option: string): Promise<void> {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function slideToConfirm(page: Page, name: string): Promise<void> {
  const slider = page.getByRole("slider", { name });
  // Alert dialogs move focus to their least destructive action on mount. Wait for that to land
  // before focusing the slider, or the deferred move can steal focus mid-hold and cancel it.
  await expect(page.getByRole("alertdialog").getByRole("button", { name: "Cancel" })).toBeFocused();
  await slider.focus();
  await expect(slider).toBeFocused();
  await page.keyboard.down(" ");
  await page.waitForTimeout(1100);
  await page.keyboard.up(" ");
}

async function setReviewDate(page: Page, date: string): Promise<void> {
  const setReviewDateButton = page.getByRole("button", { name: "Set review date" }).first();
  if (await setReviewDateButton.isVisible().catch(() => false)) {
    await setReviewDateButton.click();
  }
  const [year, month, day] = date.split("-");
  await page.getByRole("spinbutton", { name: "month" }).focus();
  await page.keyboard.type(month);
  await page.getByRole("spinbutton", { name: "day" }).focus();
  await page.keyboard.type(day);
  await page.getByRole("spinbutton", { name: "year" }).focus();
  await page.keyboard.type(year);
}

declare global {
  interface Window {
    __softRefreshMarker?: string;
    __cspViolations?: string[];
  }
}

test.describe("chat UI", () => {
  test.use({ serviceWorkers: "block" });

  test("gates signed-out users and exposes sign-in and onboarding", async ({ page }) => {
    const state = createMockApiState({ signedIn: false });
    await installMockApi(page, state);

    await page.goto("/");
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();

    await page.getByRole("button", { name: "Use a recovery code" }).click();
    await expect(page.getByRole("button", { name: "Sign in with recovery code" })).toBeVisible();

    await page.goto("/onboarding?invite=test-invite-token");
    await expect(page.getByRole("heading", { name: "Set up your account" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create a passkey" })).toBeVisible();
  });

  test("routes a fresh instance through first-run admin setup", async ({ page }) => {
    const state = createMockApiState({ signedIn: false, setupRequired: true });
    await installMockApi(page, state);

    await page.goto("/sign-in");
    await expect(page).toHaveURL(/\/setup$/);
    await expect(page.getByRole("heading", { name: "Set up Refrisson" })).toBeVisible();
    await page.getByLabel("Your name").fill("Admin");
    await page.getByLabel("Email", { exact: true }).fill("admin@example.test");
    await page.getByRole("button", { name: "Continue to passkey" }).click();

    await expect(page).toHaveURL(/\/onboarding\?invite=setup-invite-token$/);
    await expect(page.getByRole("heading", { name: "Set up your account" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create a passkey" })).toBeVisible();
  });

  test("lets people paste an invite and retries setup status errors", async ({ page }) => {
    const state = createMockApiState({ signedIn: false, setupStatusError: true });
    await installMockApi(page, state);

    await page.goto("/onboarding");
    await expect(page.getByRole("heading", { name: "Setup could not load" })).toBeVisible();
    await expect(
      page.getByText("Refrisson could not check whether setup is needed."),
    ).toBeVisible();
    state.setupStatusError = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "Invite needed" })).toBeVisible();
    await expect(
      page.getByText(
        "Create an account with an invite link. Ask the person who set up Refrisson for an invite. Or paste your link or code below.",
      ),
    ).toBeVisible();

    const inviteInput = page.getByLabel("Invite link or code");
    await inviteInput.fill("not a valid invite!");
    await page.getByRole("button", { name: "Continue setup" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Enter a valid invite link or invite code.",
    );
    await inviteInput.fill("https://refrisson.test/onboarding?invite=invite-abc123");
    await page.getByRole("button", { name: "Continue setup" }).click();
    await expect(page).toHaveURL(/\/onboarding\?invite=invite-abc123$/);
    await expect(page.getByRole("heading", { name: "Set up your account" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create a passkey" })).toBeVisible();
  });

  test("serves the built app with a strict CSP and no violations", async ({ page }) => {
    const state = createMockApiState({ signedIn: false });
    await installMockApi(page, state);
    await page.addInitScript(() => {
      window.__cspViolations = [];
      window.addEventListener("securitypolicyviolation", (event) => {
        window.__cspViolations?.push(`${event.effectiveDirective}: ${event.blockedURI}`);
      });
    });

    const response = await page.goto("/sign-in");
    expect(response?.headers()["content-security-policy"]).toContain("script-src 'self'");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const violations = () => page.evaluate(() => window.__cspViolations ?? []);
    await expect.poll(violations).toEqual([]);

    await page.getByRole("button", { name: "Use a recovery code" }).click();
    await page.getByLabel("Email", { exact: true }).fill("person@example.test");
    await page.getByLabel("Recovery code", { exact: true }).fill("TEST-CODE");
    await page.getByRole("button", { name: "Sign in with recovery code" }).click();
    await expect(page.locator(".auth-error")).toBeVisible();
    await expect.poll(violations).toEqual([]);
  });

  test("serves signed-in glass controls under CSP without violations", async ({ page }) => {
    const state = createMockApiState({
      notes: [
        {
          id: "note-csp",
          title: "Garden plan",
          body: "Paint the fence.",
          tags: ["garden"],
          sourceUrl: null,
          sourceMessageId: null,
          epistemic: null,
          status: "active",
          reviewBy: null,
          createdAt: "2026-12-16T10:00:00.000Z",
          updatedAt: "2026-12-16T10:00:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);
    await page.addInitScript(() => {
      window.__cspViolations = [];
      window.addEventListener("securitypolicyviolation", (event) => {
        window.__cspViolations?.push(`${event.effectiveDirective}: ${event.blockedURI}`);
      });
    });
    const violations = () => page.evaluate(() => window.__cspViolations ?? []);

    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await showSettingsSection(page, "Providers");
    await page.getByRole("button", { name: "Provider preset" }).click();
    await expect(page.getByText("Model providers", { exact: true })).toBeVisible();
    await page.getByRole("menuitem", { name: /OpenCode Go/ }).click();
    await showSettingsSection(page, "Access");
    await page.getByRole("button", { name: "Generate recovery codes" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

    await page.goto("/notes");
    await page.getByRole("button", { name: "Tags: All" }).click();
    await page.getByRole("menuitemradio", { name: "garden" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "New note" }).click();
    await page.getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: "Stale", exact: true }).click();

    await page.goto("/memory");
    await expect(page.getByRole("combobox", { name: "Search memories" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Review pending proposals" })).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect.poll(violations).toEqual([]);
  });

  test("streams Markdown, copies code, edits, and regenerates a reply", async ({ page }) => {
    const state = createMockApiState({
      replyText: "Plan:\n\n```ts\nconst answer = 42;\n```\n\nDone.",
      editReplyText: "Edited **reply**",
      retryReplyText: "Regenerated **reply**",
    });
    await installMockApi(page, state);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as unknown as { __copied?: string }).__copied = text;
          },
        },
      });
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();

    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Plan my day");
    await page.getByRole("button", { name: "Send message" }).click();

    await expect(page.getByText("const answer = 42;")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { name: "Plan my day" })).toBeVisible();
    await expect(page.locator(".model-chip")).toHaveText("deepseek-v4.1-flash");
    await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
    const timestamps = page.locator(".message-timestamp");
    await expect(timestamps).toHaveCount(2);
    await expect(timestamps.first()).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
    await expect(timestamps.first()).not.toBeEmpty();

    await page.getByRole("button", { name: "Copy code" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __copied?: string }).__copied),
    ).toContain("const answer = 42;");

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const editBox = page.getByRole("textbox", { name: "Edit message" });
    await expect(page.getByText("Saving removes 1 later message.")).toBeVisible();
    await editBox.fill("Plan my week");
    await page.getByRole("button", { name: "Save and replace" }).click();
    await expect(page.getByText("Edited reply")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("const answer = 42;")).toHaveCount(0);

    await page.getByRole("button", { name: "Regenerate" }).click();
    await expect(page.getByText("Regenerated reply")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Edited reply")).toHaveCount(0);
  });

  test("keeps settings tabs and slider value inside the mobile viewport at max text size", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.setItem("refrisson.textScale", "120");
    });
    await installMockApi(page, createMockApiState());
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    const layout = await page.evaluate(() => {
      const tabs = document.querySelector(".settings-section-tabs");
      const value = document.querySelector(".settings-slider-row .t-reel");
      const panel = document.querySelector('section[aria-labelledby="appearance-title"]');
      if (!tabs || !value || !panel) return null;
      const valueRect = value.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      return {
        documentWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        tabsScrollWidth: tabs.scrollWidth,
        tabsClientWidth: tabs.clientWidth,
        valueRight: valueRect.right,
        valueTop: valueRect.top,
        valueBottom: valueRect.bottom,
        valueWidth: valueRect.width,
        panelRight: panelRect.right,
      };
    });
    expect(layout).not.toBeNull();
    expect(layout?.documentWidth).toBeLessThanOrEqual(layout?.innerWidth ?? 0);
    expect(layout?.tabsScrollWidth).toBeLessThanOrEqual((layout?.tabsClientWidth ?? 0) + 1);
    expect(layout?.valueWidth ?? 0).toBeGreaterThan(0);
    expect(layout?.valueRight ?? 0).toBeLessThan((layout?.panelRight ?? 0) - 8);
  });

  test("orders settings panels with setup actions before inspection and destructive controls", async ({
    page,
  }) => {
    await installMockApi(page, createMockApiState());
    await page.goto("/settings");
    const panelIds = () =>
      page
        .locator(".settings-section:not([hidden]) .settings-section__panels > section")
        .evaluateAll((panels) => panels.map((panel) => panel.id));

    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    expect(await panelIds()).toEqual([
      "profile",
      "appearance",
      "install-guide",
      "privacy",
      "about",
    ]);
    await expect(page.locator("#notifications")).toHaveCount(0);
    await expect(page.locator("#data-export")).toHaveCount(0);

    await showSettingsSection(page, "Access");
    expect(await panelIds()).toEqual(["passkeys", "recovery", "invites", "sessions", "account"]);
    await expect(page.locator("#profile")).toHaveCount(1);
    await expect(page.locator("#profile")).toBeHidden();
    await expect(page.locator("#data-export")).toHaveCount(0);

    await showSettingsSection(page, "Providers");
    expect(await panelIds()).toEqual([
      "provider-credentials",
      "default-model",
      "model-catalog",
      "model-checks",
      "usage",
    ]);
    await expect(page.locator("#passkeys")).toHaveCount(1);
    await expect(page.locator("#passkeys")).toBeHidden();

    await showSettingsSection(page, "Data");
    expect(await panelIds()).toEqual(["data-export", "audit-log", "delete-account"]);
    await expect(page.locator("#provider-credentials")).toHaveCount(1);
    await expect(page.locator("#provider-credentials")).toBeHidden();
    await expect(page.locator(".settings-section:not([hidden])")).toHaveCount(1);
  });

  test("keeps settings tabs visible and resets scroll when switching sections on mobile", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installMockApi(page, createMockApiState());
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();

    await page.locator(".page-scroll").evaluate((element) => {
      element.scrollTop = 360;
    });
    await expect
      .poll(() => page.locator(".page-scroll").evaluate((element) => element.scrollTop))
      .toBe(360);

    const geometry = await page.evaluate(() => {
      const scroll = document.querySelector(".page-scroll")?.getBoundingClientRect();
      const tabs = document.querySelector(".settings-tabs-sticky")?.getBoundingClientRect();
      if (!scroll || !tabs) throw new Error("Missing settings scroll or tabs");
      return {
        scrollTop: scroll.top,
        tabsTop: tabs.top,
        tabsBottom: tabs.bottom,
      };
    });
    expect(geometry.tabsTop).toBeLessThanOrEqual(geometry.scrollTop + 1);
    expect(geometry.tabsBottom).toBeGreaterThan(geometry.scrollTop);

    await page.locator(".settings-section-tabs").getByText("Access", { exact: true }).click();
    await expect(
      page.locator(".settings-section__head").getByRole("heading", { name: "Access", exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => page.locator(".page-scroll").evaluate((element) => element.scrollTop))
      .toBe(0);
  });

  test("opens a long conversation at the bottom and keeps manual jump controls", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState();
    const messages: MockMessage[] = [];
    for (let index = 1; index <= 12; index += 1) {
      const base = Date.parse("2026-12-16T10:00:00.000Z") + index * 2000;
      messages.push(
        {
          id: `message-long-user-${index}`,
          conversationId: "conversation-1",
          role: "user",
          content: `Question ${index}: ${"Tell me about the garden plan. ".repeat(6)}`,
          status: "complete",
          model: null,
          sequence: index * 2 - 1,
          citations: [],
          feedback: null,
          createdAt: new Date(base).toISOString(),
          updatedAt: new Date(base).toISOString(),
        },
        {
          id: `message-long-assistant-${index}`,
          conversationId: "conversation-1",
          role: "assistant",
          content: `Answer ${index}: ${"Sage green paint suits the garden fence. ".repeat(10)}`,
          status: "complete",
          model: "opencode-go/deepseek-v4.1-flash",
          sequence: index * 2,
          citations: [],
          feedback: null,
          createdAt: new Date(base + 1000).toISOString(),
          updatedAt: new Date(base + 1000).toISOString(),
        },
      );
    }
    addMockConversation(state, "Long thread", messages);
    await installMockApi(page, state);

    await page.goto("/?conversation=conversation-1");
    await expect(page.locator(".message-row--assistant").last()).toContainText("Answer 12:");
    const distance = () =>
      page
        .locator(".thread-scroll")
        .evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
    await expect.poll(distance).toBeLessThan(20);
    await expect(page.locator(".latest-jump")).toHaveCount(0);

    await page.locator(".thread-scroll").evaluate((element) => {
      element.scrollTop = 0;
      element.dispatchEvent(new Event("scroll"));
    });
    await expect(page.locator(".latest-jump")).toBeVisible();
    await page.locator(".latest-jump").click();
    await expect.poll(distance).toBeLessThan(20);
    await expect(page.locator(".latest-jump")).toHaveCount(0);
  });

  test("restores the last conversation within 15 minutes and clears it on new chat", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState();
    const conversation = addMockConversation(state, "Last chat", [
      {
        id: "message-last-user",
        conversationId: "conversation-1",
        role: "user",
        content: "Remember the garden plan",
        status: "complete",
        model: null,
        sequence: 1,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T10:00:00.000Z",
        updatedAt: "2026-12-16T10:00:00.000Z",
      },
      {
        id: "message-last-assistant",
        conversationId: "conversation-1",
        role: "assistant",
        content: "Last answer stays available.",
        status: "complete",
        model: "opencode-go/deepseek-v4.1-flash",
        sequence: 2,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T10:00:01.000Z",
        updatedAt: "2026-12-16T10:00:01.000Z",
      },
    ]);
    expect(conversation.id).toBe("conversation-1");
    await installMockApi(page, state);

    await page.goto("/?conversation=conversation-1");
    await expect(page.locator(".message-row--assistant").last()).toContainText(
      "Last answer stays available.",
    );

    await page.locator(".bottom-dock").getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    const stored = await page.evaluate(() => {
      const raw = window.localStorage.getItem("refrisson.lastConversation.v2.user-1");
      return raw ? (JSON.parse(raw) as { id?: string; savedAt?: number }) : null;
    });
    expect(stored?.id).toBe("conversation-1");
    expect(typeof stored?.savedAt).toBe("number");

    await page.locator(".bottom-dock").getByRole("link", { name: "Chat" }).click();
    await expect(page).toHaveURL(/\/\?conversation=conversation-1$/);
    await expect(page.locator(".message-row--assistant").last()).toContainText(
      "Last answer stays available.",
    );

    await page.locator(".bottom-dock").getByRole("link", { name: "Settings" }).click();
    await page.evaluate(() => {
      const raw = window.localStorage.getItem("refrisson.lastConversation.v2.user-1");
      if (!raw) throw new Error("Missing last conversation");
      const value = JSON.parse(raw) as { id: string; savedAt: number };
      value.savedAt = Date.now() - 16 * 60 * 1000;
      window.localStorage.setItem("refrisson.lastConversation.v2.user-1", JSON.stringify(value));
    });
    await page.locator(".bottom-dock").getByRole("link", { name: "Chat" }).click();
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await expect(page).not.toHaveURL(/conversation=/);

    await page.goto("/?conversation=conversation-1");
    await expect(page.locator(".message-row--assistant").last()).toContainText(
      "Last answer stays available.",
    );
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    expect(
      await page.evaluate(() =>
        window.localStorage.getItem("refrisson.lastConversation.v2.user-1"),
      ),
    ).toBeNull();
    await page.locator(".bottom-dock").getByRole("link", { name: "Settings" }).click();
    await page.locator(".bottom-dock").getByRole("link", { name: "Chat" }).click();
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
  });

  test("follows a long reply to the bottom and labels note tools", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const longReply = Array.from(
      { length: 36 },
      (_, index) => `Line ${index + 1}: keep the fence sage green and check the gate.`,
    ).join("\n\n");
    const state = createMockApiState({
      replyText: longReply,
      memoryCitations: [
        {
          id: "note-garden",
          index: 1,
          kind: "note",
          title: "Garden plan",
          meta: "Note · Updated 2026-12-16",
        },
      ],
      toolEvents: [
        {
          toolCallId: "call-note-search",
          toolName: "note_search",
          args: { query: "garden fence" },
          output: "[1] Garden plan",
        },
        {
          toolCallId: "call-note-read",
          toolName: "note_read",
          args: { id: "note-garden" },
          output: "Garden plan body",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("What does my garden note say?");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Line 36:")).toBeVisible({ timeout: 10_000 });
    const distance = () =>
      page
        .locator(".thread-scroll")
        .evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
    await expect.poll(distance).toBeLessThan(20);
    await expect(page.locator(".latest-jump")).toHaveCount(0);

    const toolSteps = page.locator(".tool-steps");
    const toolTrigger = toolSteps.getByRole("button", { name: /Note tools/ });
    await expect(toolTrigger).toContainText("Note tools");
    await toolTrigger.click();
    await expect(toolSteps).toContainText("Search notes");
    await expect(toolSteps).toContainText("Read note");
    await expect(toolSteps).toContainText("garden fence");

    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible();
    await expect(shelf.locator(".source-row")).toBeHidden();
    const showSources = shelf.getByRole("button", { name: "Show sources" });
    await expect(showSources).toHaveAttribute("aria-expanded", "false");
    await expect(showSources).toContainText("Show");
    await showSources.click();
    await expect(shelf.locator(".source-row")).toBeVisible();
    await expect(shelf.getByRole("button", { name: "Hide sources" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    await expect(page.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save to notes" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remember this" })).toBeVisible();
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Helpful", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Not helpful" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Save to notes" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Remember this" })).toHaveCount(0);
  });

  test("labels tools, explains their behavior, and shows active modes above the composer", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await expect(page.locator(".suggestion-list")).toHaveCount(0);
    await expect(page.locator(".composer")).toHaveClass(/composer--collapsed/);
    await expect(page.locator(".composer__extra")).toBeHidden();
    const toggle = page.locator(".composer__toggle");
    await expect(toggle).toHaveText("");
    await expect(page.getByRole("button", { name: "Show chat tools" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await toggle.click();
    await expect(page.locator(".composer__extra")).toBeVisible();
    await expect(page.getByRole("button", { name: "Hide chat tools" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const extraAboveInput = await page.evaluate(() => {
      const extra = document.querySelector(".composer__extra")?.getBoundingClientRect();
      const row = document.querySelector(".composer__row")?.getBoundingClientRect();
      return Boolean(extra && row && extra.bottom <= row.top + 1);
    });
    expect(extraAboveInput).toBe(true);
    const guide = page.getByRole("list", { name: "How chat tools behave" });
    await expect(guide).toContainText("Web search");
    await expect(guide).toContainText("Incognito");
    await expect(guide).toContainText("Notes & memory");
    await expect(guide).toContainText("Search the web for current information.");
    await expect(guide).toContainText("Not saved in history, memory, or notes.");
    await expect(guide).toContainText("Used when relevant and cited.");

    const geometry = () =>
      page.evaluate(() => {
        const box = (selector: string) => {
          const rect = document.querySelector(selector)?.getBoundingClientRect();
          return rect ? { top: rect.top, bottom: rect.bottom } : null;
        };
        return {
          composer: box(".composer"),
          modes: box(".composer__active-modes"),
          row: box(".composer__row"),
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      });
    const initialLayout = await geometry();
    expect(initialLayout.modes).toBeNull();
    expect(initialLayout.composer?.bottom ?? 0).toBeLessThanOrEqual(initialLayout.innerHeight);

    const search = page.getByRole("button", { name: "Web search", exact: true });
    await search.click();
    await expect(
      page.getByRole("button", { name: "Hide chat tools, Web search on" }),
    ).toBeVisible();
    await expect(page.locator(".composer__active-modes")).toContainText("Web search on");
    const searchLayout = await geometry();
    expect(searchLayout.modes?.bottom ?? 0).toBeLessThanOrEqual((searchLayout.row?.top ?? 0) + 1);
    expect(searchLayout.scrollWidth).toBeLessThanOrEqual(searchLayout.innerWidth);
    expect(searchLayout.composer?.bottom ?? 0).toBeLessThanOrEqual(searchLayout.innerHeight);
    await search.click();
    await expect(page.locator(".composer__active-modes")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hide chat tools" })).toBeVisible();

    await page.getByRole("button", { name: "Start incognito chat" }).click();
    await expect(page.getByRole("heading", { name: "Start an incognito chat" })).toBeVisible();
    await expect(page.locator(".composer__active-modes")).toContainText("Incognito on");
    await expect(page.getByRole("button", { name: "Hide chat tools, Incognito on" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Turn off incognito chat" })).toBeVisible();
    await expect(guide).toContainText("On. Not saved in history, memory, or notes.");
    await expect(guide).toContainText("Off for this chat.");
    const incognitoLayout = await geometry();
    expect(incognitoLayout.scrollWidth).toBeLessThanOrEqual(incognitoLayout.innerWidth);
    expect(incognitoLayout.composer?.bottom ?? 0).toBeLessThanOrEqual(incognitoLayout.innerHeight);

    await search.click();
    await expect(page.locator(".composer__active-mode--search")).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const read = (selector: string) => {
            const element = document.querySelector(selector);
            return element ? getComputedStyle(element).color : "";
          };
          const searchPill = read(".composer__active-mode--search");
          const searchIcon = read(".composer-tool--search.is-active svg");
          const incognitoPill = read(".composer__active-mode--incognito");
          const incognitoIcon = read(".composer-tool--incognito.is-active svg");
          return (
            Boolean(searchPill) &&
            searchPill === searchIcon &&
            incognitoPill === incognitoIcon &&
            searchPill !== incognitoPill
          );
        }),
      )
      .toBe(true);
  });

  test("keeps the bottom dock indicator aligned without Proposals in primary navigation", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installMockApi(page, createMockApiState());
    for (const path of ["/", "/memory", "/notes", "/settings"]) {
      await page.goto(path);
      await expect(page.locator(".dock-link[aria-current='page']")).toBeVisible();
      const geometry = await page.evaluate(() => {
        const active = document
          .querySelector(".dock-link[aria-current='page']")
          ?.getBoundingClientRect();
        const slider = document.querySelector(".dock-slider")?.getBoundingClientRect();
        if (!active || !slider) return null;
        return {
          dx: slider.x - active.x,
          dy: slider.y - active.y,
          dw: slider.width - active.width,
          dh: slider.height - active.height,
        };
      });
      expect(geometry).not.toBeNull();
      expect(Math.abs(geometry?.dx ?? 99)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry?.dy ?? 99)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry?.dw ?? 99)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry?.dh ?? 99)).toBeLessThanOrEqual(1);
    }
    await expect(page.locator(".bottom-dock").getByRole("link", { name: "Proposals" })).toHaveCount(
      0,
    );
    await page.goto("/proposals");
    await expect(page.locator(".dock-slider")).toBeVisible();
    await expect(page.locator(".dock-link[aria-current='location']")).toHaveText(/Memory/);
  });

  test("keeps chat chrome compact and gives the composer more width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installMockApi(page, createMockApiState());
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();

    const mobile = await page.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        return rect ? { width: rect.width, height: rect.height } : null;
      };
      return {
        topbar: box(".topbar"),
        toolbar: box(".chat-toolbar"),
        dock: box(".bottom-dock"),
        toolbarButton: box(".chat-toolbar button"),
        composer: box(".composer"),
        send: box('.composer__row button[aria-label="Send message"]'),
        toggle: box(".composer__toggle"),
        input: box(".composer__input"),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    expect(mobile.topbar?.height ?? Infinity).toBeLessThanOrEqual(52);
    expect(mobile.toolbar?.height ?? Infinity).toBeLessThanOrEqual(52);
    expect(mobile.dock?.height ?? Infinity).toBeLessThanOrEqual(58);
    expect(mobile.toolbarButton?.height ?? Infinity).toBeLessThanOrEqual(48);
    expect(mobile.composer?.width ?? 0).toBeGreaterThanOrEqual(340);
    expect(mobile.send?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(mobile.send?.width ?? Infinity).toBeLessThanOrEqual(48);
    expect(mobile.send?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(mobile.send?.height ?? Infinity).toBeLessThanOrEqual(48);
    expect(mobile.toggle?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(mobile.toggle?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(mobile.toggle?.height ?? Infinity).toBeLessThanOrEqual(48);
    expect(mobile.input?.width ?? 0).toBeGreaterThanOrEqual(180);
    expect(mobile.scrollWidth).toBeLessThanOrEqual(mobile.innerWidth);

    await page.setViewportSize({ width: 1188, height: 800 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    const desktop = await page.evaluate(() => {
      const composer = document.querySelector(".composer")?.getBoundingClientRect();
      const input = document.querySelector(".composer__input")?.getBoundingClientRect();
      return {
        composerWidth: composer?.width ?? 0,
        inputWidth: input?.width ?? 0,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    expect(desktop.composerWidth).toBeGreaterThanOrEqual(840);
    expect(desktop.inputWidth).toBeGreaterThanOrEqual(600);
    expect(desktop.inputWidth / desktop.composerWidth).toBeGreaterThanOrEqual(0.7);
    expect(desktop.scrollWidth).toBeLessThanOrEqual(desktop.innerWidth);
  });

  test("keeps the composer input anchored when its tools open or a message wraps", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState({
      credentials: [
        {
          id: "credential-composer",
          provider: "opencode-go",
          lastFour: "1234",
          algorithm: "aes-256-gcm",
          keyVersion: 1,
          createdAt: "2026-12-16T10:00:00.000Z",
          lastUsedAt: null,
        },
      ],
    });
    await installMockApi(page, state);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();

    const metrics = () =>
      page.evaluate(() => {
        const box = (selector: string) => {
          const rect = document.querySelector(selector)?.getBoundingClientRect();
          return rect ? { top: rect.top, bottom: rect.bottom } : null;
        };
        return {
          composer: box(".composer"),
          extra: box(".composer__extra"),
          row: box(".composer__row"),
          scrollY: window.scrollY,
          documentHeight: document.documentElement.scrollHeight,
          innerHeight: window.innerHeight,
        };
      });
    const collapsed = await metrics();
    await page.getByRole("button", { name: "Show chat tools" }).click();
    await expect(page.locator(".composer__extra")).toBeVisible();
    const expanded = await metrics();
    expect(expanded.composer?.bottom).toBeCloseTo(collapsed.composer?.bottom ?? 0, 1);
    expect(expanded.extra?.bottom).toBeLessThanOrEqual((expanded.row?.top ?? 0) + 1);
    expect(expanded.scrollY).toBe(0);
    expect(expanded.documentHeight).toBe(expanded.innerHeight);

    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Line one\nLine two\nLine three\nLine four\nLine five");
    const wrapped = await metrics();
    expect(wrapped.composer?.bottom).toBeCloseTo(collapsed.composer?.bottom ?? 0, 1);
    expect(wrapped.row?.bottom).toBeCloseTo(expanded.row?.bottom ?? 0, 1);
    expect(wrapped.row?.top ?? 0).toBeLessThan(expanded.row?.top ?? 0);
    expect(wrapped.scrollY).toBe(0);
    expect(wrapped.documentHeight).toBe(wrapped.innerHeight);
  });

  test("centers the mobile empty chat and uses app ground behind the safe area", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installMockApi(
      page,
      createMockApiState({
        credentials: [
          {
            id: "credential-mobile",
            provider: "opencode-go",
            lastFour: "1234",
            algorithm: "aes-256-gcm",
            keyVersion: 1,
            createdAt: "2026-12-16T10:00:00.000Z",
            lastUsedAt: null,
          },
        ],
      }),
    );
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();

    const geometry = await page.evaluate(() => {
      const topbar = document.querySelector(".topbar")?.getBoundingClientRect();
      const toolbar = document.querySelector(".chat-toolbar")?.getBoundingClientRect();
      const empty = document.querySelector(".chat-empty")?.getBoundingClientRect();
      const composer = document.querySelector(".composer-wrap")?.getBoundingClientRect();
      const carafe = document.querySelector(".chat-empty__carafe");
      const thread = document.querySelector(".thread-scroll");
      const frame = document.querySelector(".app-frame");
      if (!topbar || !toolbar || !empty || !composer || !carafe || !thread || !frame) {
        throw new Error("Missing empty chat layout elements");
      }
      const carafeStyle = getComputedStyle(carafe);
      const threadStyle = getComputedStyle(thread);
      return {
        emptyCenter: empty.top + empty.height / 2,
        availableCenter: (toolbar.bottom + composer.top) / 2,
        carafeFilter: carafeStyle.filter,
        threadMask: threadStyle.maskImage || threadStyle.webkitMaskImage,
        frameBackground: getComputedStyle(frame).backgroundColor,
        htmlBackground: getComputedStyle(document.documentElement).backgroundColor,
        bodyBackground: getComputedStyle(document.body).backgroundColor,
      };
    });

    expect(Math.abs(geometry.emptyCenter - geometry.availableCenter)).toBeLessThanOrEqual(4);
    expect(geometry.carafeFilter).toBe("none");
    expect(geometry.threadMask).toBe("none");
    expect(geometry.htmlBackground).toBe(geometry.frameBackground);
    expect(geometry.bodyBackground).toBe(geometry.frameBackground);

    await page.getByRole("button", { name: "Show chat tools" }).click();
    const selectors = await page.evaluate(() => {
      const row = document.querySelector(".composer__meta-row")?.getBoundingClientRect();
      const model = document
        .querySelector(".composer__meta-row > .model-chip--button")
        ?.getBoundingClientRect();
      const thinking = document.querySelector(".thinking-chip")?.getBoundingClientRect();
      const context = document.querySelector(".context-chip")?.getBoundingClientRect();
      const tools = document
        .querySelector(".composer__tools .liquid-button-group")
        ?.getBoundingClientRect();
      if (!row || !model || !thinking || !context || !tools) {
        throw new Error("Missing composer selector geometry");
      }
      return {
        rowWidth: row.width,
        modelWidth: model.width,
        modelBottom: model.bottom,
        thinkingTop: thinking.top,
        thinkingRight: thinking.right,
        thinkingBottom: thinking.bottom,
        thinkingWidth: thinking.width,
        contextTop: context.top,
        contextLeft: context.left,
        contextBottom: context.bottom,
        toolsTop: tools.top,
      };
    });

    expect(selectors.modelWidth).toBeGreaterThanOrEqual(selectors.rowWidth - 1);
    expect(selectors.thinkingTop).toBeGreaterThanOrEqual(selectors.modelBottom);
    expect(Math.abs(selectors.thinkingTop - selectors.contextTop)).toBeLessThanOrEqual(1);
    expect(selectors.contextLeft).toBeGreaterThan(selectors.thinkingRight);
    expect(selectors.thinkingWidth).toBeGreaterThan(60);
    expect(selectors.toolsTop).toBeGreaterThanOrEqual(
      Math.max(selectors.thinkingBottom, selectors.contextBottom),
    );
  });

  test("keeps composer order and bounds at desktop and max text size", async ({ page }) => {
    await page.setViewportSize({ width: 1188, height: 800 });
    await installMockApi(
      page,
      createMockApiState({
        credentials: [
          {
            id: "credential-composer-scale",
            provider: "opencode-go",
            lastFour: "1234",
            algorithm: "aes-256-gcm",
            keyVersion: 1,
            createdAt: "2026-12-16T10:00:00.000Z",
            lastUsedAt: null,
          },
        ],
      }),
    );
    await page.goto("/");
    await page.getByRole("button", { name: "Show chat tools" }).click();

    const measure = () =>
      page.evaluate(() => {
        const composer = document.querySelector(".composer")?.getBoundingClientRect();
        const tools = document
          .querySelector(".composer__tools .liquid-button-group")
          ?.getBoundingClientRect();
        const model = document
          .querySelector(".composer__meta-row > .model-chip--button")
          ?.getBoundingClientRect();
        const thinking = document.querySelector(".thinking-chip")?.getBoundingClientRect();
        const context = document.querySelector(".context-chip")?.getBoundingClientRect();
        if (!composer || !tools || !model || !thinking || !context) {
          throw new Error("Missing composer controls");
        }
        return {
          composerRight: composer.right,
          tools: { top: tools.top, bottom: tools.bottom, left: tools.left, right: tools.right },
          model: { top: model.top, bottom: model.bottom, left: model.left, right: model.right },
          thinking: {
            top: thinking.top,
            bottom: thinking.bottom,
            left: thinking.left,
            right: thinking.right,
          },
          context: {
            top: context.top,
            bottom: context.bottom,
            left: context.left,
            right: context.right,
          },
          documentWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });

    const center = (box: { top: number; bottom: number }) => (box.top + box.bottom) / 2;
    const desktop = await measure();
    expect(Math.abs(center(desktop.tools) - center(desktop.model))).toBeLessThanOrEqual(2);
    expect(Math.abs(center(desktop.model) - center(desktop.thinking))).toBeLessThanOrEqual(2);
    expect(Math.abs(center(desktop.thinking) - center(desktop.context))).toBeLessThanOrEqual(2);
    expect(desktop.tools.right).toBeLessThanOrEqual(desktop.model.left);
    expect(desktop.model.right).toBeLessThanOrEqual(desktop.thinking.left);
    expect(desktop.thinking.right).toBeLessThanOrEqual(desktop.context.left);
    expect(desktop.context.right).toBeLessThanOrEqual(desktop.composerRight);
    expect(desktop.documentWidth).toBeLessThanOrEqual(desktop.innerWidth);

    await page.evaluate(() => {
      window.localStorage.setItem("refrisson.textScale", "120");
    });
    await page.reload();
    await expect(page.locator(".composer")).toBeVisible();
    const showTools = page.getByRole("button", { name: "Show chat tools" });
    if (await showTools.isVisible()) await showTools.click();
    await expect(page.locator(".composer__extra")).toBeVisible();

    const scaledDesktop = await measure();
    expect(scaledDesktop.model.right).toBeLessThanOrEqual(scaledDesktop.composerRight);
    expect(scaledDesktop.thinking.right).toBeLessThanOrEqual(scaledDesktop.composerRight);
    expect(scaledDesktop.context.right).toBeLessThanOrEqual(scaledDesktop.composerRight);
    expect(scaledDesktop.tools.right).toBeLessThanOrEqual(scaledDesktop.composerRight);
    expect(scaledDesktop.documentWidth).toBeLessThanOrEqual(scaledDesktop.innerWidth);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await measure();
    expect(mobile.model.bottom).toBeLessThanOrEqual(mobile.tools.top);
    expect(mobile.thinking.bottom).toBeLessThanOrEqual(mobile.tools.top);
    expect(mobile.context.bottom).toBeLessThanOrEqual(mobile.tools.top);
    expect(mobile.model.right).toBeLessThanOrEqual(mobile.composerRight);
    expect(mobile.thinking.right).toBeLessThanOrEqual(mobile.context.left);
    expect(mobile.context.right).toBeLessThanOrEqual(mobile.composerRight);
    expect(mobile.tools.right).toBeLessThanOrEqual(mobile.composerRight);
    expect(mobile.documentWidth).toBeLessThanOrEqual(mobile.innerWidth);
  });

  test("shows missing-provider guidance above the composer and links to setup", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState({ requireCredential: true });
    await installMockApi(page, state);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();

    await expect(page.getByText("Connect a model provider")).toBeVisible();
    await expect(page.getByRole("link", { name: "Set up provider" })).toBeVisible();

    const noticeGeometry = await page.evaluate(() => {
      const card = document.querySelector(".chat-empty__card")?.getBoundingClientRect();
      const onboarding = document.querySelector(".chat-onboarding")?.getBoundingClientRect();
      const composer = document.querySelector(".composer")?.getBoundingClientRect();
      if (!card || !onboarding || !composer) throw new Error("Missing onboarding geometry");
      return {
        gapAbove: onboarding.top - card.bottom,
        gapBelow: composer.top - onboarding.bottom,
      };
    });
    expect(noticeGeometry.gapAbove).toBeGreaterThanOrEqual(12);
    expect(noticeGeometry.gapBelow).toBeGreaterThanOrEqual(12);

    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Hello there");
    await page.getByRole("button", { name: "Send message" }).click();

    const banner = page.locator(".chat-error-wrap .stream-error");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("No credential is configured for provider opencode-go");
    await expect(banner).toBeInViewport();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(page.locator(".chat-onboarding")).toHaveCount(0);

    const iconColor = await banner
      .locator("svg")
      .first()
      .evaluate((element) => getComputedStyle(element).color);
    const dangerColor = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--color-danger)";
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    expect(iconColor).toBe(dangerColor);

    await page.getByRole("link", { name: "Configure provider" }).click();
    await expect(page).toHaveURL(/\/settings#provider-credentials$/);
    const providerPanel = page.locator("#provider-credentials");
    await expect(providerPanel).toBeInViewport();
    await expect(
      providerPanel.getByRole("heading", { name: "Provider credentials" }),
    ).toBeFocused();
    await providerPanel.getByLabel("Provider", { exact: true }).fill("opencode-go");
    await providerPanel.getByLabel("API key", { exact: true }).fill("sk-test-secret-1234");
    await providerPanel.getByRole("button", { name: "Save credential" }).click();
    await expect(
      providerPanel.locator(".settings-item").filter({ hasText: "opencode-go" }),
    ).toBeVisible();

    const credentialsLoaded = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/providers/credentials") &&
        response.request().method() === "GET",
    );
    await page.getByRole("link", { name: "Chat", exact: true }).click();
    await credentialsLoaded;
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await expect(page.locator(".chat-onboarding")).toHaveCount(0);

    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Hello again");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Here is a plan.")).toBeVisible();
  });

  test("soft refreshes the active conversation from the standalone header", async ({ page }) => {
    const base = "2026-12-16T10:00:00.000Z";
    const state = createMockApiState();
    addMockConversation(state, "First title", [
      {
        id: "soft-refresh-user",
        conversationId: "conversation-1",
        role: "user",
        content: "Hello",
        status: "complete",
        model: null,
        sequence: 1,
        citations: [],
        feedback: null,
        createdAt: base,
        updatedAt: base,
      },
      {
        id: "soft-refresh-assistant",
        conversationId: "conversation-1",
        role: "assistant",
        content: "First answer",
        status: "complete",
        model: "opencode-go/deepseek-v4.1-flash",
        sequence: 2,
        citations: [],
        feedback: null,
        createdAt: base,
        updatedAt: base,
      },
    ]);
    await installMockApi(page, state);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      window.__softRefreshMarker = "kept";
    });
    await page.goto("/?conversation=conversation-1");
    await expect(page.getByText("First answer")).toBeVisible();
    await expect(page.locator(".page-title")).toHaveText("First title");

    const conversation = state.conversations[0];
    const messages = state.messages["conversation-1"];
    if (!conversation || !messages) throw new Error("Expected seeded conversation");
    conversation.title = "Second title";
    messages.push({
      id: "soft-refresh-assistant-2",
      conversationId: "conversation-1",
      role: "assistant",
      content: "Second answer",
      status: "complete",
      model: "opencode-go/deepseek-v4.1-flash",
      sequence: 3,
      citations: [],
      feedback: null,
      createdAt: base,
      updatedAt: base,
    });

    await expect(page.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByText("Second answer")).toBeVisible();
    await expect(page.locator(".page-title")).toHaveText("Second title");
    expect(await page.evaluate(() => window.__softRefreshMarker)).toBe("kept");
  });

  test("saves a reply to memory and links back to its source message", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState({
      replyText:
        "Sage green it is — a soft, muted choice that sits well against most foliage. It feels calm and natural next to timber.",
      memoryProposal: "The garden fence is sage green.",
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("What paint for the fence?");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText(/Sage green it is/i)).toBeVisible({
      timeout: 10_000,
    });

    await page.getByRole("button", { name: "Remember this" }).click();
    const proposal = page.getByRole("textbox", { name: "Memory proposal" });
    await expect(proposal).toHaveValue("The garden fence is sage green.");
    await expect(page.getByRole("button", { name: "Save memory" })).toBeInViewport();
    await proposal.fill("The garden fence paint is sage green.");
    await page.getByRole("button", { name: "Save memory" }).click();
    await expect(page.getByText("Saved to memory.")).toBeVisible();

    await page.getByRole("link", { name: "Open memory" }).click();
    await expect(page).toHaveURL(/\/memory$/);
    await expect(page.getByText("The garden fence paint is sage green.")).toBeVisible();
    await expect(page.getByText("active", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "Open source message" }).click();
    await expect(page).toHaveURL(/conversation=conversation-1/);
    await expect(page).toHaveURL(/message=assistant-/);
    await expect(page.locator(".message-row--assistant.is-target")).toBeVisible();
  });

  test("shows the model memory proposal as an editable prompt and saves it on confirm", async ({
    page,
  }) => {
    const state = createMockApiState({
      replyText: "Sage green it is.",
      memoryToolProposal: {
        text: "The garden fence paint is sage green.",
        reason: "User chose sage green for the fence",
      },
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("I chose sage green for the garden fence. Please remember that.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Sage green it is.")).toBeVisible({ timeout: 10_000 });

    const proposalBox = page.getByRole("textbox", { name: "Proposed memory text" });
    await expect(page.getByText("Save this as a memory?")).toBeVisible();
    await expect(page.getByText("User chose sage green for the fence")).toBeVisible();
    await expect(proposalBox).toHaveValue("The garden fence paint is sage green.");

    // Reload restores the still-pending proposal from the server list.
    await page.reload();
    await expect(page.getByText("Sage green it is.")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("textbox", { name: "Proposed memory text" })).toHaveValue(
      "The garden fence paint is sage green.",
    );

    await page
      .getByRole("textbox", { name: "Proposed memory text" })
      .fill("The garden fence paint is sage green and muted.");
    await page.getByRole("button", { name: "Save memory" }).click();
    await expect(page.getByText("Saved to memory.")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Proposed memory text" })).toHaveCount(0);

    // After reload the accepted proposal stays gone and the memory exists.
    await page.reload();
    await expect(page.getByText("Sage green it is.")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("textbox", { name: "Proposed memory text" })).toHaveCount(0);
    await page.goto("/memory");
    await expect(page.getByText("The garden fence paint is sage green and muted.")).toBeVisible();
  });

  test("shows the model note proposal as an editable prompt and saves it on confirm", async ({
    page,
  }) => {
    const state = createMockApiState({
      replyText: "I have drafted that as a note for your review.",
      noteToolProposal: {
        title: "Staging deploy",
        body: "Clear the cache before deploying.\n\n- Restart the service\n- Verify staging",
        tags: ["deploy"],
        reason: "User asked to record the deploy step",
      },
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Save a note that the cache must be cleared before staging deploys.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("I have drafted that as a note for your review.")).toBeVisible({
      timeout: 10_000,
    });

    await expect(page.getByText("Save this as a note?")).toBeVisible();
    await expect(page.getByText("User asked to record the deploy step")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Proposed note title" })).toHaveValue(
      "Staging deploy",
    );
    const createBodyDisclosure = page.locator(".note-capture .note-body-disclosure");
    await expect(createBodyDisclosure).not.toHaveAttribute("open", "");
    await expect(page.locator(".note-capture .note-preview")).toBeVisible();
    const proposalParity = await page.locator(".note-capture .note-preview").evaluate((element) => {
      const read = (node: Element | null) => {
        if (!node) throw new Error("missing prose node");
        const style = getComputedStyle(node);
        return {
          color: style.color,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight,
          opacity: style.opacity,
        };
      };
      return {
        paragraph: read(element.querySelector("p")),
        listItem: read(element.querySelector("li")),
      };
    });
    expect(proposalParity.listItem).toEqual(proposalParity.paragraph);
    await page.locator(".note-capture .note-disclosure__summary").click();
    await expect(createBodyDisclosure).toHaveAttribute("open", "");
    await expect(page.getByRole("textbox", { name: "Proposed note body" })).toHaveValue(
      "Clear the cache before deploying.\n\n- Restart the service\n- Verify staging",
    );

    // Reload restores the still-pending proposal from the server list.
    await page.reload();
    await expect(page.getByText("I have drafted that as a note for your review.")).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("textbox", { name: "Proposed note title" })).toHaveValue(
      "Staging deploy",
    );
    await expect(createBodyDisclosure).not.toHaveAttribute("open", "");
    await page.locator(".note-capture .note-disclosure__summary").click();
    await expect(createBodyDisclosure).toHaveAttribute("open", "");
    await expect(page.getByRole("textbox", { name: "Proposed note body" })).toHaveValue(
      "Clear the cache before deploying.\n\n- Restart the service\n- Verify staging",
    );

    await page
      .getByRole("textbox", { name: "Proposed note body" })
      .fill("Edited: clear the cache, then deploy.");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Saved to notes.")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Proposed note title" })).toHaveCount(0);

    await page.goto("/notes");
    await expect(page.getByText("Staging deploy").first()).toBeVisible();
    await expect(page.getByText("deploy", { exact: true }).first()).toBeVisible();
  });

  test("proposes memory updates and deletes and applies them after confirmation", async ({
    page,
  }) => {
    const state = createMockApiState({
      memories: [
        {
          id: "memory-fence",
          scope: "private",
          text: "The fence paint is sage green.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-17T12:00:00.000Z",
          updatedAt: "2026-12-17T12:00:00.000Z",
        },
      ],
      replyText: "I have a memory change for your review.",
      memoryToolProposal: {
        action: "update",
        targetMemoryId: "memory-fence",
        previousText: "The fence paint is sage green.",
        text: "The fence paint is forest green.",
        reason: "User corrected the colour",
      },
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("The fence paint is forest green, please update that memory.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("I have a memory change for your review.")).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText("Update this memory?")).toBeVisible();
    const memoryDiff = page.locator(".memory-proposal .text-diff--words");
    await expect(memoryDiff).toContainText("sage");
    const removedWords = (await memoryDiff.locator("del").allTextContents()).join("");
    const addedWords = (await memoryDiff.locator("ins").allTextContents()).join("");
    expect(removedWords).toContain("sage");
    expect(addedWords).toContain("forest");
    await expect(page.getByRole("textbox", { name: "Proposed memory text" })).toHaveValue(
      "The fence paint is forest green.",
    );
    await page.getByRole("button", { name: "Update memory" }).click();
    await expect(page.getByText("Memory updated.")).toBeVisible();
    await expect.poll(() => state.memories[0]?.text).toBe("The fence paint is forest green.");

    state.memoryToolProposal = {
      action: "delete",
      targetMemoryId: "memory-fence",
      text: "The fence paint is forest green.",
      reason: "User asked to remove the outdated memory",
    };
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Delete that memory.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Delete this memory?")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Delete memory" }).click();
    await expect(page.getByText("Memory deleted.")).toBeVisible();
    await expect.poll(() => state.memories[0]?.status).toBe("superseded");
  });

  test("proposes note updates and deletes and applies them after confirmation", async ({
    page,
  }) => {
    const state = createMockApiState({
      notes: [
        {
          id: "note-fence",
          title: "Garden plan",
          body: "Paint the fence.",
          tags: ["garden"],
          sourceUrl: null,
          sourceMessageId: null,
          epistemic: null,
          status: "active",
          reviewBy: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
      ],
      replyText: "I have a note change for your review.",
      noteToolProposal: {
        action: "update",
        targetNoteId: "note-fence",
        targetTitle: "Garden plan",
        title: "Garden plan",
        body: "Paint the fence sage green.",
        tags: ["garden", "home"],
        reason: "User added the paint colour",
      },
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Update the garden plan with sage green paint.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("I have a note change for your review.")).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText("Update this note?")).toBeVisible();
    const updateCard = page.locator(".note-capture").filter({ hasText: "Update this note?" });
    await expect(updateCard.locator(".proposal-diff")).toContainText("Paint the fence.");
    await expect(updateCard.locator(".text-diff__line--add")).toContainText(
      "Paint the fence sage green.",
    );
    await expect(updateCard.locator(".text-diff--words")).toContainText("home");
    await expect(updateCard.locator(".note-preview")).toHaveCount(0);
    await expect(updateCard.locator(".note-body-disclosure")).not.toHaveAttribute("open", "");
    await updateCard.locator(".note-disclosure__summary").click();
    await expect(updateCard.locator(".note-body-disclosure")).toHaveAttribute("open", "");
    await expect(page.getByRole("textbox", { name: "Proposed note body" })).toHaveValue(
      "Paint the fence sage green.",
    );
    await page.getByRole("button", { name: "Update note" }).click();
    await expect(page.getByText("Updated note.")).toBeVisible();
    await expect.poll(() => state.notes[0]?.body).toBe("Paint the fence sage green.");

    state.noteToolProposal = {
      action: "delete",
      targetNoteId: "note-fence",
      targetTitle: "Garden plan",
      title: "Garden plan",
      body: "Paint the fence sage green.",
      tags: ["garden", "home"],
      reason: "User asked to delete the note",
    };
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Delete that note.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Delete this note?")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Delete note" }).click();
    await expect(page.getByText("Deleted note.")).toBeVisible();
    await expect.poll(() => state.notes.length).toBe(0);
  });

  test("searches, edits, deletes, and restores memories with history", async ({ page }) => {
    const state = createMockApiState({
      memories: [
        {
          id: "memory-fence",
          scope: "private",
          text: "The fence paint is sage green.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-17T12:00:00.000Z",
          updatedAt: "2026-12-17T12:00:00.000Z",
        },
        {
          id: "memory-bins",
          scope: "private",
          text: "Bins go out on Tuesday.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-17T11:00:00.000Z",
          updatedAt: "2026-12-17T11:00:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/memory");
    const fenceText = () =>
      page.locator(".memory-card__text").filter({ hasText: "The fence paint is sage green." });
    const forestText = () =>
      page.locator(".memory-card__text").filter({ hasText: "The fence paint is forest green." });
    const binsText = () =>
      page.locator(".memory-card__text").filter({ hasText: "Bins go out on Tuesday." });
    await expect(fenceText()).toBeVisible();
    await expect(binsText()).toBeVisible();

    const search = page.getByRole("combobox", { name: "Search memories" });
    await search.fill("sage");
    await expect(
      page.locator(".memory-card").filter({ hasText: "The fence paint is sage green." }),
    ).toBeVisible();
    await expect(
      page.locator(".memory-card").filter({ hasText: "Bins go out on Tuesday." }),
    ).toHaveCount(0);

    await search.fill("");
    await expect(binsText()).toBeVisible();

    const fenceCard = page
      .locator(".memory-card")
      .filter({ hasText: "The fence paint is sage green." });
    await fenceCard.getByRole("button", { name: /^Edit memory:/ }).click();
    await page.getByLabel("Edit memory text").fill("The fence paint is forest green.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(notifications(page).getByText("Memory updated.")).toBeVisible();
    await expect(forestText()).toBeVisible();

    const editedCard = page
      .locator(".memory-card")
      .filter({ hasText: "The fence paint is forest green." });
    await editedCard.getByRole("button", { name: /^Memory history:/ }).click();
    const historyPanel = page.locator(".memory-history");
    await expect(historyPanel.getByText("Before edit")).toBeVisible();
    await expect(historyPanel.getByText("The fence paint is sage green.")).toBeVisible();
    await historyPanel.getByRole("button", { name: /^Restore version from/ }).click();
    await expect(notifications(page).getByText("Memory restored.")).toBeVisible();
    await expect(fenceText()).toBeVisible();

    const restoredCard = page
      .locator(".memory-card")
      .filter({ hasText: "The fence paint is sage green." });
    await restoredCard.getByRole("button", { name: /^Move memory to Deleted:/ }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Move to Deleted", exact: true })
      .click();
    await expect(notifications(page).getByText("Memory moved to Deleted.")).toBeVisible();
    await expect(fenceText()).toHaveCount(0);

    await page.getByRole("radio", { name: "Deleted", exact: true }).click();
    const deletedCard = page
      .locator(".memory-card")
      .filter({ hasText: "The fence paint is sage green." });
    await expect(deletedCard).toBeVisible();
    await expect(deletedCard.locator(".memory-status")).toHaveText("deleted");
    await deletedCard.getByRole("button", { name: /^Restore memory:/ }).click();
    await expect(notifications(page).getByText("Memory restored.")).toBeVisible();
    await expect(fenceText()).toHaveCount(0);

    await page.getByRole("radio", { name: "Active", exact: true }).click();
    await expect(fenceText()).toBeVisible();

    const activeFenceCard = page
      .locator(".memory-card")
      .filter({ hasText: "The fence paint is sage green." });
    await activeFenceCard.getByRole("button", { name: /^Forget memory permanently:/ }).click();
    await slideToConfirm(page, "Slide to forget permanently");
    await expect(notifications(page).getByText("Memory forgotten.")).toBeVisible();
    await expect(fenceText()).toHaveCount(0);
    await page.getByRole("radio", { name: "Deleted", exact: true }).click();
    await expect(fenceText()).toHaveCount(0);
  });

  test("shows the memory review digest, flags conflicts and duplicates, and marks stale memories reviewed", async ({
    page,
  }) => {
    const state = createMockApiState({
      memories: [
        {
          id: "memory-stale",
          scope: "private",
          text: "The boiler service is due in March.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2026-01-01T00:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-16T09:00:00.000Z",
          updatedAt: "2026-12-16T09:00:00.000Z",
        },
        {
          id: "memory-bins-a",
          scope: "private",
          text: "Bins go out on Tuesday.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-16T09:01:00.000Z",
          updatedAt: "2026-12-16T09:01:00.000Z",
        },
        {
          id: "memory-bins-b",
          scope: "private",
          text: "bins go out on tuesday!",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-16T09:02:00.000Z",
          updatedAt: "2026-12-16T09:02:00.000Z",
        },
        {
          id: "memory-shed-sage",
          scope: "private",
          text: "The shed door paint is sage green.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-16T09:03:00.000Z",
          updatedAt: "2026-12-16T09:03:00.000Z",
        },
        {
          id: "memory-shed-navy",
          scope: "private",
          text: "The shed door paint is navy blue.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-16T09:04:00.000Z",
          updatedAt: "2026-12-16T09:04:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/memory");
    const reviewPanel = page.locator(".memory-review");
    await expect(reviewPanel.getByRole("heading", { name: "Memories to review" })).toBeVisible();
    await expect(reviewPanel.locator("time").first()).toHaveAttribute("dateTime", "2026-12-14");
    await expect(reviewPanel).not.toContainText("2026-12-210");
    const digest = reviewPanel.locator(".memory-review__digest");
    await expect(digest).toContainText("3 need review");
    await expect(digest).toContainText("1 review due");
    await expect(digest).toContainText("1 duplicates");
    await expect(digest).toContainText("1 conflicts");
    await expect(reviewPanel.locator("h3#memory-review-due")).toBeHidden();
    const expandReview = reviewPanel.getByRole("button", {
      name: "Expand memories to review",
    });
    await expect(expandReview).toHaveAttribute("aria-expanded", "false");
    await expandReview.click();
    await expect(reviewPanel.getByRole("heading", { name: "Review due" })).toBeVisible();
    await expect(reviewPanel.getByText("Duplicate", { exact: true })).toBeVisible();
    await expect(reviewPanel.getByText("Conflict", { exact: true })).toBeVisible();
    await expect(reviewPanel.getByText("The boiler service is due in March.")).toBeVisible();
    await expect(reviewPanel.getByText("The shed door paint is sage green.")).toBeVisible();
    await expect(reviewPanel.getByText("The shed door paint is navy blue.")).toBeVisible();
    await expect(reviewPanel).toContainText("Why it was flagged:");
    await expect(reviewPanel.getByRole("button", { name: /^Open memory:/ }).first()).toBeVisible();
    await page.reload();
    await expect(
      reviewPanel.getByRole("button", { name: "Collapse memories to review" }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(reviewPanel.getByText("The boiler service is due in March.")).toBeVisible();

    const conflictCard = page
      .locator(".memory-card")
      .filter({ hasText: "The shed door paint is navy blue." });
    await expect(conflictCard.locator(".memory-review-badge--conflict")).toHaveText("Conflict");

    await reviewPanel.getByRole("button", { name: /^Mark memory reviewed:/ }).click();
    await expect(notifications(page).getByText("Memory marked reviewed.")).toBeVisible();
    await expect(digest).toContainText("0 review due");
    await expect(reviewPanel.getByText("The boiler service is due in March.")).toHaveCount(0);
    const staleCard = page
      .locator(".memory-card")
      .filter({ hasText: "The boiler service is due in March." });
    await expect(staleCard.locator(".memory-review-badge--stale")).toHaveCount(0);

    await conflictCard.getByRole("button", { name: /^Move memory to Deleted:/ }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Move to Deleted", exact: true })
      .click();
    await expect(notifications(page).getByText("Memory moved to Deleted.")).toBeVisible();
    await expect(digest).toContainText("0 conflicts");
    await expect(reviewPanel.getByText("The shed door paint is navy blue.")).toHaveCount(0);
    await expect(reviewPanel.getByText("The shed door paint is sage green.")).toHaveCount(0);
    await expect(digest).toContainText("1 duplicates");
  });

  test("RC4 review due deep link opens the disclosure and focuses its heading", async ({
    page,
  }) => {
    const state = createMockApiState({
      memories: [
        {
          id: "memory-stale",
          scope: "private",
          text: "The boiler service is due in March.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2026-01-01T00:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-16T09:00:00.000Z",
          updatedAt: "2026-12-16T09:00:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);
    await page.goto("/review");
    await page.getByRole("link", { name: /Memories due for review/ }).click();
    await expect(page).toHaveURL(/\/memory#memory-review-due$/);
    const heading = page.locator("h3#memory-review-due");
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(
      page.locator(".memory-review").getByRole("button", { name: /^Mark memory reviewed:/ }),
    ).toBeVisible();
  });

  test("reviews pending memory and note proposals in separate bulk screens", async ({ page }) => {
    const state = createMockApiState({
      pendingProposals: [
        {
          id: "proposal-memory-1",
          action: "create",
          text: "The fence paint is sage green.",
          reason: "User confirmed the colour",
          status: "pending",
          createdAt: "2026-12-16T09:00:00.000Z",
        },
      ],
      pendingNoteProposals: [
        {
          id: "proposal-note-1",
          action: "create",
          title: "Garden plan",
          body: "Paint the fence.",
          tags: ["garden"],
          reason: "User asked to save a note",
          status: "pending",
          createdAt: "2026-12-16T09:01:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/proposals?kind=memory");
    await expect(page.getByRole("heading", { name: "Memory proposals (1)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Note proposals (1)" })).toHaveCount(0);
    await expect(page.getByText("0 of 1 selected")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm selected" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Dismiss selected" })).toBeDisabled();

    const memoryCheckbox = page.getByRole("checkbox", {
      name: /^Create memory · The fence paint is sage green\.$/,
    });
    await expect(memoryCheckbox).not.toBeChecked();
    const memoryText = page.getByLabel(/^Proposed text \(/);
    await memoryText.fill("The fence paint is forest green.");
    await memoryCheckbox.check();
    await expect(page.getByText("1 of 1 selected")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm selected" })).toBeEnabled();
    await page.getByRole("button", { name: "Confirm selected" }).click();
    const confirmDialog = page.getByRole("alertdialog");
    await expect(confirmDialog).toContainText("Confirm 1 selected proposal?");
    await expect(confirmDialog).toContainText("This applies 1 new memory.");
    await confirmDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Memory proposals (1)" })).toBeVisible();
    expect(state.memories).toHaveLength(0);

    await page.getByRole("button", { name: "Confirm selected" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm selected" }).click();
    await expect(
      notifications(page).getByText("Confirmed 1 proposal.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "No pending memory proposals" })).toBeVisible();
    expect(
      state.memories.some((memory) => memory.text === "The fence paint is forest green."),
    ).toBe(true);
    expect(state.notes).toHaveLength(0);

    await page.getByRole("link", { name: "Note proposals (1)" }).click();
    await expect(page.getByRole("heading", { name: "Note proposals (1)" })).toBeVisible();
    const noteCheckbox = page.getByRole("checkbox", { name: /^Create note · Garden plan$/ });
    await expect(noteCheckbox).not.toBeChecked();
    await noteCheckbox.check();
    await page.getByRole("button", { name: "Dismiss selected" }).click();
    const dismissDialog = page.getByRole("alertdialog");
    await expect(dismissDialog).toContainText("Dismiss 1 selected proposal?");
    await expect(dismissDialog).toContainText("This removes 1 new note from the list.");
    await expect(dismissDialog).toContainText("Notes do not change.");
    await dismissDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: "Note proposals (1)" })).toBeVisible();
    await page.getByRole("button", { name: "Dismiss selected" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Dismiss selected" }).click();
    await expect(
      notifications(page).getByText("Dismissed 1 proposal.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "No pending note proposals" })).toBeVisible();
    expect(state.notes).toHaveLength(0);
  });

  test("keeps stale proposals on the row, shows diffs, and guards edited drafts", async ({
    page,
  }) => {
    const state = createMockApiState({
      memories: [
        {
          id: "memory-fence",
          scope: "private",
          text: "The fence paint is sage green.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-17T12:00:00.000Z",
          updatedAt: "2026-12-17T12:00:00.000Z",
        },
        {
          id: "memory-bins",
          scope: "private",
          text: "Bins go out on Tuesday.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-17T11:00:00.000Z",
          updatedAt: "2026-12-17T11:00:00.000Z",
        },
      ],
      pendingProposals: [
        {
          id: "stale-update",
          action: "update",
          targetMemoryId: "memory-fence",
          previousText: "The fence paint is sage green.",
          text: "The fence paint is navy blue.",
          reason: "User changed the colour",
          status: "pending",
          createdAt: "2026-12-16T09:00:00.000Z",
        },
        {
          id: "memory-delete",
          action: "delete",
          targetMemoryId: "memory-bins",
          previousText: "Bins go out on Tuesday.",
          text: "Bins go out on Tuesday.",
          reason: "User asked to delete this memory",
          status: "pending",
          createdAt: "2026-12-16T09:01:00.000Z",
        },
      ],
      pendingNoteProposals: [
        {
          id: "note-update",
          action: "update",
          targetNoteId: "note-garden",
          targetTitle: "Garden plan",
          title: "Garden plan",
          body: "Paint the fence sage green.",
          tags: ["garden"],
          changedFields: ["body"],
          reason: "Added the paint colour",
          status: "pending",
          createdAt: "2026-12-16T09:02:00.000Z",
        },
      ],
      staleProposalIds: ["stale-update"],
    });
    state.notes.push({
      id: "note-garden",
      title: "Garden plan",
      body: "Paint the fence.",
      tags: ["garden"],
      sourceUrl: null,
      sourceMessageId: null,
      epistemic: null,
      status: "active",
      reviewBy: null,
      createdAt: "2026-12-16T08:00:00.000Z",
      updatedAt: "2026-12-16T08:00:00.000Z",
    });
    await installMockApi(page, state);

    await page.goto("/proposals?kind=memory");
    await expect(page.getByRole("heading", { name: "Memory proposals (2)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Note proposals (1)" })).toHaveCount(0);
    await expect(page.getByText("0 of 2 selected")).toBeVisible();

    const updateRow = page.locator('[data-proposal-id="stale-update"]');
    await expect(updateRow.getByRole("checkbox", { name: /^Update memory ·/ })).not.toBeChecked();
    await expect(updateRow).toContainText("Current and proposed");
    const memoryChanges = updateRow.locator(".text-diff--words");
    const removedMemoryWords = (await memoryChanges.locator("del").allTextContents()).join("");
    const addedMemoryWords = (await memoryChanges.locator("ins").allTextContents()).join("");
    expect(removedMemoryWords).toContain("sage");
    expect(removedMemoryWords).toContain("green");
    expect(addedMemoryWords).toContain("navy");
    expect(addedMemoryWords).toContain("blue");
    await expect(updateRow.getByLabel(/^Proposed text \(/)).toHaveValue(
      "The fence paint is navy blue.",
    );
    await page.getByRole("link", { name: "Note proposals (1)" }).click();
    await expect(page.getByRole("heading", { name: "Note proposals (1)" })).toBeVisible();
    const noteRow = page.locator('[data-proposal-id="note-update"]');
    await expect(noteRow.getByRole("checkbox", { name: /^Update note ·/ })).not.toBeChecked();
    await expect(noteRow).toContainText("Changes");
    await expect(noteRow.locator(".text-diff__line--remove")).toContainText("Paint the fence.");
    await expect(noteRow.locator(".text-diff__line--add")).toContainText(
      "Paint the fence sage green.",
    );
    await expect(noteRow.getByLabel(/^Body \(/)).toHaveValue("Paint the fence sage green.");
    await expect(noteRow.getByRole("combobox", { name: /^Status \(/ })).toContainText("Active");
    await page.getByRole("link", { name: "Memory proposals (2)" }).click();
    await expect(page.getByRole("heading", { name: "Memory proposals (2)" })).toBeVisible();

    await updateRow.getByRole("checkbox").check();
    await page.locator('[data-proposal-id="memory-delete"]').getByRole("checkbox").check();
    await expect(page.getByText("2 of 2 selected")).toBeVisible();
    await page.getByRole("button", { name: "Confirm selected" }).click();
    const confirmDialog = page.getByRole("alertdialog");
    await expect(confirmDialog).toContainText("Confirm 2 selected proposals?");
    await expect(confirmDialog).toContainText(
      "This applies 1 memory update and 1 memory deletion.",
    );
    await expect(confirmDialog).toContainText("This deletes 1 memory.");
    await confirmDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(state.memories.find((memory) => memory.id === "memory-bins")?.status).toBe("active");

    await page.getByRole("button", { name: "Confirm selected" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm selected" }).click();
    await expect(updateRow.getByRole("alert")).toContainText(
      "This memory changed after the proposal was created. Review it again before confirming.",
    );
    await expect(page.getByRole("alertdialog")).toContainText("Could not confirm 1 proposal.");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(updateRow).toBeVisible();
    await expect(updateRow.getByRole("alert")).toContainText(
      "This memory changed after the proposal was created. Review it again before confirming.",
    );
    await expect(page.locator('[data-proposal-id="memory-delete"]')).toHaveCount(0);
    expect(state.memories.find((memory) => memory.id === "memory-bins")?.status).toBe("superseded");
    expect(state.memories.find((memory) => memory.id === "memory-fence")?.text).toBe(
      "The fence paint is sage green.",
    );
    await page.getByRole("link", { name: "Note proposals (1)" }).click();
    await expect(page.getByRole("heading", { name: "Note proposals (1)" })).toBeVisible();

    await noteRow.getByLabel(/^Body \(/).fill("Paint the fence forest green.");
    const chatLink = page.locator(".side-rail").getByRole("link", { name: "Chat", exact: true });
    await chatLink.click();
    const leaveDialog = page.getByRole("alertdialog");
    await expect(leaveDialog).toContainText("Leave this page?");
    await expect(leaveDialog).toContainText("Your unsaved changes will be lost.");
    await leaveDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/proposals\?kind=note$/);
    await chatLink.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Leave page" }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("shows cited sources with ribbon provenance, collapsed by default", async ({ page }) => {
    const state = createMockApiState({
      replyText: "Check the fence [1] and the forecast [2] before you paint.",
      citations: [
        {
          id: "citation-memory-1",
          index: 1,
          kind: "memory",
          title: "Fence paint — sage green",
          meta: "Reviewed 12 Nov",
          quote: "Sage green exterior paint on the back fence.",
        },
        {
          id: "citation-web-2",
          index: 2,
          kind: "web",
          title: "Met Office — Saturday forecast",
          meta: "weather.example",
          snippet: "Dry until late afternoon with light cloud.",
          url: "https://weather.example/forecast",
        },
        {
          id: "citation-web-3",
          index: 3,
          kind: "web",
          title: "Uncited extra result",
          meta: "extra.example",
          snippet: "Never cited in the answer.",
          url: "https://extra.example/result",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page.getByRole("button", { name: "Show chat tools" }).click();
    const searchToggle = page.getByRole("button", { name: "Web search", exact: true });
    await expect(searchToggle).toHaveAttribute("aria-pressed", "false");
    await searchToggle.click();
    await expect(searchToggle).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Can I paint the fence?");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.locator(".assistant-answer")).toHaveAttribute("aria-busy", "false");

    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible();
    await expect(shelf.locator(".ribbon")).toHaveCount(2);
    const webRow = shelf.locator(".source-row--web").first();
    const memoryRow = shelf.locator(".source-row--memory");
    // Nothing is expanded by default, and the uncited result stays hidden.
    await expect(webRow).not.toHaveClass(/is-active/);
    await expect(memoryRow).not.toHaveClass(/is-active/);
    await expect(webRow.getByText("Dry until late afternoon with light cloud.")).toHaveCount(0);
    await expect(shelf.getByText("Uncited extra result")).toHaveCount(0);
    await expect(shelf.getByRole("button", { name: "Load 1 more source" })).toBeVisible();

    await webRow.locator(".source-row__toggle").click();
    await expect(webRow).toHaveClass(/is-active/);
    await expect(webRow.getByText("Dry until late afternoon with light cloud.")).toBeVisible();

    const memoryBead = page.getByRole("button", { name: /Open source 1:/ });
    await memoryBead.click();
    await expect(memoryRow).toHaveClass(/is-active/);
    await expect(webRow).not.toHaveClass(/is-active/);
    await expect(memoryBead).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".ribbon--memory.is-active")).toHaveCount(1);

    await shelf.getByRole("button", { name: "Load 1 more source" }).click();
    await expect(shelf.getByText("Uncited extra result")).toBeVisible();
  });

  test("scrolls to the source when a citation indicator is clicked", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState({
      replyText: [
        "See the source [2].",
        "",
        ...Array.from(
          { length: 24 },
          (_, index) => `Paragraph ${index + 1} explains the details in more depth.`,
        ),
      ].join("\n\n"),
      citations: [
        {
          id: "citation-other",
          index: 1,
          kind: "web",
          title: "Other source",
          meta: "other.example",
          url: "https://other.example/result",
        },
        {
          id: "citation-target",
          index: 2,
          kind: "web",
          title: "Target source",
          meta: "target.example",
          snippet: "The source the answer cites.",
          url: "https://target.example/result",
        },
      ],
    });
    await installMockApi(page, state);
    await page.goto("/");
    await page.getByRole("button", { name: "Show chat tools" }).click();
    await page.getByRole("button", { name: "Web search", exact: true }).click();
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Show me the source.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.locator(".assistant-answer")).toHaveAttribute("aria-busy", "false");

    const thread = page.locator(".thread-scroll");
    await thread.evaluate((element) => {
      element.scrollTop = 0;
      element.dispatchEvent(new Event("scroll"));
    });
    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf.locator(".source-row")).toBeHidden();
    await page.getByRole("button", { name: /Open source 2:/ }).click();
    const row = shelf.locator(".source-row--web").first();
    await expect(row).toHaveClass(/is-active/);
    await expect(row).toBeInViewport();
    await expect(row.locator(".source-row__toggle")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(row.getByRole("link", { name: "Open source" })).toBeFocused();
    expect(await thread.evaluate((element) => element.scrollTop)).toBeGreaterThan(200);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const container = document.querySelector(".thread-scroll")?.getBoundingClientRect();
          const active = document.querySelector(".source-row.is-active")?.getBoundingClientRect();
          return container && active ? active.top - container.top : 0;
        }),
      )
      .toBeGreaterThanOrEqual(14);
    await expect(page.locator(".latest-jump")).toHaveCount(0);
  });

  test("keeps the latest jump hidden when a citation source is already visible at the bottom", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState();
    const conversation = addMockConversation(state, "Garden plan notes");
    const timestamp = "2026-12-16T10:00:00.000Z";
    state.messages[conversation.id] = [
      {
        id: "citation-visible-user",
        conversationId: conversation.id,
        role: "user",
        content: "What is on my garden plan for the fence?",
        status: "complete",
        model: null,
        sequence: 1,
        citations: [],
        feedback: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: "citation-visible-assistant",
        conversationId: conversation.id,
        role: "assistant",
        content:
          "Your garden plan lists the fence section and the sage green paint [1]. You can review the weekend tasks in the note.",
        status: "complete",
        model: "opencode-go/deepseek-v4.1-flash",
        sequence: 2,
        citations: [
          {
            id: "citation-visible-note",
            index: 1,
            kind: "note",
            title: "Garden plan",
            meta: "Garden notes",
            snippet: "Fence: sage green paint, two coats.",
          },
        ],
        feedback: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ];
    await installMockApi(page, state);
    await page.goto(`/?conversation=${conversation.id}`);
    await expect(page.locator(".assistant-answer")).toContainText("sage green paint");
    await expect(page.locator(".latest-jump")).toHaveCount(0);

    await page.getByRole("button", { name: /Open source 1:/ }).click();
    const row = page.locator(".source-row.is-active");
    await expect(row).toBeVisible();
    await expect(row).toBeInViewport();
    await expect(page.locator(".latest-jump")).toHaveCount(0);
  });

  test("keeps a cited source fully visible while smooth scrolling from the sticky bottom", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const state = createMockApiState();
    const conversation = addMockConversation(state, "Kitchen & garden");
    const timestamp = "2026-12-16T10:00:00.000Z";
    const message = (
      id: string,
      role: "user" | "assistant",
      content: string,
      sequence: number,
      citations: MockMessage["citations"] = [],
    ): MockMessage => ({
      id,
      conversationId: conversation.id,
      role,
      content,
      status: "complete",
      model: null,
      sequence,
      citations,
      feedback: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    state.messages[conversation.id] = [
      message("citation-user", "user", "Earlier question.", 1),
      message(
        "citation-assistant",
        "assistant",
        "Rain forecast says light rain likely from early afternoon. [1]",
        2,
        [
          {
            id: "citation-weather",
            index: 1,
            kind: "web",
            title: "Kitchen & garden weather",
            meta: "weather.example",
            snippet: "Light rain likely from early afternoon. The morning stays dry.",
            url: "https://weather.example/forecast",
          },
        ],
      ),
      message("citation-testing", "user", "Testing.", 3),
      message(
        "citation-latest",
        "assistant",
        `Working fine here. ${Array.from(
          { length: 8 },
          (_, index) => `Paragraph ${index + 1} about the garden fence and paint.`,
        ).join(" ")}`,
        4,
      ),
    ];
    await installMockApi(page, state);
    await page.goto(`/?conversation=${conversation.id}`);
    await expect(page.locator(".assistant-answer").last()).toBeVisible();
    const thread = page.locator(".thread-scroll");
    await expect.poll(() => thread.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

    await page.getByRole("button", { name: /Open source 1:/ }).click();
    const activeRow = page.locator(".source-row.is-active");
    await expect(activeRow).toBeVisible();
    await page.waitForTimeout(900);
    const geometry = await page.evaluate(() => {
      const container = document.querySelector(".thread-scroll")?.getBoundingClientRect();
      const active = document.querySelector(".source-row.is-active")?.getBoundingClientRect();
      return container && active
        ? {
            top: active.top - container.top,
            bottom: container.bottom - active.bottom,
          }
        : null;
    });
    expect(geometry).not.toBeNull();
    if (!geometry) return;
    expect(geometry.top).toBeGreaterThanOrEqual(14);
    expect(geometry.bottom).toBeGreaterThanOrEqual(0);
  });

  test("shows memory and note provenance and persists answer feedback", async ({ page }) => {
    const state = createMockApiState({
      replyText: "The fence paint is sage green [1]. Notes say bins go out Tuesday [2].",
      memoryCitations: [
        {
          id: "memory-1",
          index: 1,
          kind: "memory",
          title: "The garden fence paint is sage green.",
          meta: "Review by 2027-06-17",
        },
        {
          id: "note-1",
          index: 2,
          kind: "note",
          title: "Bins go out on Tuesday",
          meta: "Garden notes",
        },
      ],
      toolEvents: [
        {
          toolCallId: "call-memory-search",
          toolName: "memory_search",
          args: { query: "garden fence paint" },
          output: "Account memory results",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("What paint did I choose?");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.locator(".assistant-answer")).toHaveAttribute("aria-busy", "false");

    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible();
    await expect(shelf.locator(".ribbon")).toHaveCount(2);
    const memoryRow = shelf.locator(".source-row--memory");
    const noteRow = shelf.locator(".source-row--note");
    await expect(memoryRow).toContainText("Memory");
    await expect(memoryRow).toContainText("The garden fence paint is sage green.");
    await expect(noteRow).toContainText("Note");
    await expect(noteRow).toContainText("Bins go out on Tuesday");
    await expect(memoryRow).not.toHaveClass(/is-active/);
    await expect(noteRow).not.toHaveClass(/is-active/);

    await noteRow.locator(".source-row__toggle").click();
    await expect(noteRow).toHaveClass(/is-active/);
    await expect(memoryRow).not.toHaveClass(/is-active/);

    const toolSteps = page.locator(".tool-steps");
    await expect(toolSteps.getByRole("button", { name: /Memory tools/ })).toContainText(
      "Memory tools",
    );

    const openMore = async () => {
      await page.getByRole("button", { name: "More actions" }).click();
    };
    const helpfulItem = () => page.getByRole("menuitem", { name: "Helpful", exact: true });
    const notHelpfulItem = () => page.getByRole("menuitem", { name: "Not helpful" });

    await openMore();
    await expect(helpfulItem()).not.toHaveClass(/is-active/);
    await expect(notHelpfulItem()).not.toHaveClass(/is-active/);
    await helpfulItem().click();

    await page.reload();
    await openMore();
    await expect(helpfulItem()).toHaveClass(/is-active/);
    await notHelpfulItem().click();

    await page.reload();
    await openMore();
    await expect(notHelpfulItem()).toHaveClass(/is-active/);
    await notHelpfulItem().click();

    await page.reload();
    await openMore();
    await expect(notHelpfulItem()).not.toHaveClass(/is-active/);
  });

  test("toggles web search and keeps source cards after reload", async ({ page }) => {
    const citation = {
      id: "web-1",
      index: 1,
      kind: "web" as const,
      title: "Example Weather — Saturday",
      meta: "example.com",
      snippet: "Dry morning with light rain later.",
      url: "https://example.com/weather/saturday",
    };
    const state = createMockApiState({
      replyText: "Forecast ready [1].",
      citations: [citation],
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page.getByRole("button", { name: "Show chat tools" }).click();
    const toggle = page.getByRole("button", { name: "Web search", exact: true });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Will it rain on Saturday?");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.locator(".assistant-answer")).toHaveAttribute("aria-busy", "false");

    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible({ timeout: 10_000 });
    await expect(shelf.locator(".source-row--web")).toContainText("Example Weather — Saturday");
    await shelf.locator(".source-row__toggle").click();
    await expect(shelf.getByText("Dry morning with light rain later.")).toBeVisible();
    await expect(shelf.getByRole("link", { name: "Open source" })).toHaveAttribute(
      "href",
      "https://example.com/weather/saturday",
    );
    expect(state.searchRequests.at(-1)).toEqual({
      path: "/api/conversations/conversation-1/messages",
      search: true,
    });
    await expect(page).toHaveURL(/conversation=conversation-1/);

    await page.reload();
    await expect(page.getByRole("region", { name: "Sources used in this answer" })).toBeVisible();
    await expect(page.getByText("Example Weather — Saturday")).toBeVisible();
    await expect(page.getByRole("button", { name: /Open source 1:/ })).toBeVisible();
  });

  test("shows collapsed web tool steps and keeps fetched citations after reload", async ({
    page,
  }) => {
    const citation = {
      id: "web-1",
      index: 1,
      kind: "web" as const,
      title: "Example Weather — Saturday",
      meta: "example.com",
      snippet: "Dry morning with light rain later.",
      quote: "Light rain from early afternoon.",
      url: "https://example.com/weather/saturday",
    };
    const state = createMockApiState({
      replyText: "Forecast ready [1].",
      citations: [citation],
      toolEvents: [
        {
          toolCallId: "call-search",
          toolName: "web_search",
          args: { query: "Will it rain on Saturday?" },
          output: "[1] Example Weather — Saturday\nURL: https://example.com/weather/saturday",
        },
        {
          toolCallId: "call-fetch",
          toolName: "web_fetch",
          args: { url: "https://example.com/weather/saturday" },
          output: "Light rain from early afternoon.",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page.getByRole("button", { name: "Show chat tools" }).click();
    await page.getByRole("button", { name: "Web search", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Will it rain on Saturday?");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("button", { name: /Open source 1:/ })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText("Forecast ready")).toBeVisible();

    const details = page.locator(".tool-steps");
    await expect(details).toBeVisible();
    const toolsToggle = details.getByRole("button", { name: /Web tools/ });
    await expect(toolsToggle).toContainText("Web tools");
    await expect(toolsToggle).toContainText("2");
    await toolsToggle.click();
    await expect(details.getByText("Web search", { exact: true })).toBeVisible();
    await expect(details.getByText("Will it rain on Saturday?")).toBeVisible();
    await expect(details.getByText("Read page", { exact: true })).toBeVisible();
    await expect(details.getByText("Light rain from early afternoon.")).toBeVisible();

    await page.reload();
    const shelfAfterReload = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelfAfterReload).toBeVisible();
    await expect(page.getByText("Light rain from early afternoon.")).toHaveCount(0);
    await shelfAfterReload.locator(".source-row__toggle").click();
    await expect(page.getByText("Light rain from early afternoon.")).toBeVisible();
  });

  test("shows search failure state and retries with search enabled", async ({ page }) => {
    const state = createMockApiState({
      searchFailure: {
        status: 502,
        error: "Search provider request failed",
        code: "SEARCH_UNAVAILABLE",
      },
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page.getByRole("button", { name: "Show chat tools" }).click();
    const toggle = page.getByRole("button", { name: "Web search", exact: true });
    await toggle.click();
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Will it rain on Saturday?");
    await page.getByRole("button", { name: "Send message" }).click();

    await expect(page.locator(".stream-error")).toContainText("Search provider request failed");
    await expect(page.getByRole("region", { name: "Sources used in this answer" })).toHaveCount(0);
    await expect(composer).toHaveValue("Will it rain on Saturday?");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(state.searchRequests).toHaveLength(1);
    expect(state.searchRequests[0]?.search).toBe(true);

    state.searchFailure = null;
    state.replyText = "Forecast ready [1].";
    state.citations = [
      {
        id: "web-1",
        index: 1,
        kind: "web",
        title: "Example Weather — Saturday",
        meta: "example.com",
        snippet: "Dry morning with light rain later.",
        url: "https://example.com/weather/saturday",
      },
    ];
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("region", { name: "Sources used in this answer" })).toBeVisible();
    expect(state.searchRequests).toHaveLength(2);
    expect(state.searchRequests.every((request) => request.search)).toBe(true);
  });

  test("stops an active reply and shows the stopped state", async ({ page }) => {
    const state = createMockApiState({ gateNextSend: true });
    await installMockApi(page, state);

    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Slow question");
    await page.getByRole("button", { name: "Send message" }).click();

    await expect(page.locator(".user-bubble").getByText("Slow question")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    await page.getByRole("button", { name: "Stop reply" }).click();

    await expect(page.getByText("Partial answer")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Stopped")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
  });

  test("resumes a reply after the app closes mid-stream", async ({ page, context }) => {
    const state = createMockApiState({
      gateNextSend: true,
      replyText: "The fence paint is finished.",
    });
    await installMockApi(page, state);

    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Slow question");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.locator(".user-bubble").getByText("Slow question")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    await expect(page).toHaveURL(/conversation=/);
    await expect.poll(() => state.pendingStream?.conversationId ?? null).not.toBeNull();

    const conversationUrl = page.url();
    await page.close();

    const reopened = await context.newPage();
    await installMockApi(reopened, state);
    await reopened.goto(conversationUrl);
    await expect(reopened.getByRole("button", { name: "Stop reply" })).toBeVisible();
    completeMockPendingStream(state);

    await expect(reopened.getByText("The fence paint is finished.")).toBeVisible();
    await expect(reopened.getByText("Reply stopped.")).toHaveCount(0);
    await expect(reopened.getByText("Stopped", { exact: true })).toHaveCount(0);
    await expect(reopened.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
  });

  test("manages conversation history with search, rename, pin, archive, restore, and delete", async ({
    page,
  }) => {
    const state = createMockApiState();
    const kitchen = addMockConversation(state, "Kitchen plans", [
      {
        id: "message-k-1",
        conversationId: "conversation-1",
        role: "user",
        content: "Kitchen question",
        status: "complete",
        model: null,
        sequence: 1,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T10:00:00.000Z",
        updatedAt: "2026-12-16T10:00:00.000Z",
      },
      {
        id: "message-k-2",
        conversationId: "conversation-1",
        role: "assistant",
        content: "Kitchen answer",
        status: "complete",
        model: "opencode-go/deepseek-v4.1-flash",
        sequence: 2,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T10:00:00.000Z",
        updatedAt: "2026-12-16T10:00:00.000Z",
      } satisfies MockMessage,
    ]);
    addMockConversation(state, "Garden notes");
    await installMockApi(page, state);

    await page.goto(`/?conversation=${kitchen.id}`);
    await expect(page.getByRole("heading", { name: "Kitchen plans" })).toBeVisible();
    await expect(page.getByText("Kitchen answer")).toBeVisible();

    await page.getByRole("button", { name: "History" }).click();
    const dialog = page.getByRole("dialog", { name: "Conversation history" });
    await expect(dialog).toBeVisible();
    const historyList = dialog.locator(".history-list");
    await expect(historyList).toContainText("Kitchen plans");
    await expect(historyList).toContainText("Garden notes");

    const historySearch = dialog.getByRole("combobox", { name: "Search conversations" });
    await historySearch.fill("garden");
    await expect(historyList).toContainText("Garden notes");
    await expect(historyList).not.toContainText("Kitchen plans");
    await historySearch.fill("");
    await expect(historyList).toContainText("Kitchen plans");

    await dialog.getByRole("button", { name: "Actions for Garden notes" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const renameInput = dialog.getByRole("textbox", { name: "Conversation title" });
    await expect(renameInput).toBeFocused();
    await renameInput.press("Escape");
    await expect(renameInput).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Actions for Garden notes" })).toBeFocused();
    await dialog.getByRole("button", { name: "Actions for Garden notes" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await dialog.getByRole("textbox", { name: "Conversation title" }).fill("Garden plan");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(historyList).toContainText("Garden plan");

    await dialog.getByRole("button", { name: "Actions for Garden plan" }).click();
    await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
    await expect(historyList).toContainText(/Pinned/);

    await dialog.getByRole("button", { name: "Actions for Garden plan" }).click();
    await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
    await expect(dialog.locator(".history-title").filter({ hasText: "Garden plan" })).toHaveCount(
      0,
    );

    await dialog.getByRole("radio", { name: "Archived", exact: true }).click();
    await expect(dialog.locator(".history-title").filter({ hasText: "Garden plan" })).toBeVisible();
    await dialog.getByRole("button", { name: "Actions for Garden plan" }).click();
    await page.getByRole("menuitem", { name: "Restore", exact: true }).click();
    await expect(dialog.locator(".history-title").filter({ hasText: "Garden plan" })).toHaveCount(
      0,
    );

    await dialog.getByRole("radio", { name: "Active", exact: true }).click();
    await expect(dialog.locator(".history-title").filter({ hasText: "Garden plan" })).toBeVisible();
    await dialog.getByRole("button", { name: "Actions for Garden plan" }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    state.failConversationDelete = true;
    const deleteDialog = page.getByRole("alertdialog");
    await deleteDialog.getByRole("button", { name: "Delete" }).click();
    await expect(deleteDialog.getByRole("alert")).toContainText(
      "Could not delete this conversation.",
    );
    await expect(dialog.locator(".history-title").filter({ hasText: "Garden plan" })).toBeVisible();
    state.failConversationDelete = false;
    await deleteDialog.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(dialog.locator(".history-title").filter({ hasText: "Garden plan" })).toHaveCount(
      0,
    );
  });

  test("creates, searches, filters, edits, and deletes notes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No notes yet" })).toBeVisible();

    await page.getByRole("button", { name: "New note" }).click();
    await expect(page.getByRole("heading", { name: "New note" })).toBeVisible();
    await expect(page.locator(".notes-editor-nav")).toBeVisible();
    await page.getByLabel("Note title", { exact: true }).fill("Garden plan");
    await page.getByLabel("Tags", { exact: true }).fill("garden, spring");
    await chooseOption(page, "Evidence", "Opinion");
    await expect(page.getByRole("region", { name: "Note preview" })).toHaveCount(0);
    await page.getByLabel("Note body").fill("   ");
    await expect(page.getByRole("region", { name: "Note preview" })).toHaveCount(0);
    await page
      .getByLabel("Note body")
      .fill("## Tasks\n\n- Paint the fence\n- Buy **sage green** paint");
    const fieldOrder = (await page.locator(".note-editor__form").innerText()).toLowerCase();
    const fieldLabels = [
      "note title",
      "tags",
      "preview",
      "note body",
      "status",
      "evidence",
      "review by",
    ];
    const fieldPositions = fieldLabels.map((label) => fieldOrder.indexOf(label));
    expect(fieldPositions.every((position) => position >= 0)).toBe(true);
    expect(fieldPositions).toEqual([...fieldPositions].sort((left, right) => left - right));
    const bodyDisclosure = page.locator(".note-body-disclosure");
    const unsavedBar = page.getByRole("region", { name: "Unsaved note changes" });
    await expect(bodyDisclosure).toHaveAttribute("open", "");
    await expect(
      page.locator(".note-preview").getByRole("heading", { name: "Tasks" }),
    ).toBeVisible();
    await expect(page.locator(".note-preview strong")).toHaveText("sage green");
    await expect(page.locator(".note-preview")).toContainText("Paint the fence");
    const previewBeforeBody = await page.evaluate(() => {
      const preview = document.querySelector(".note-editor-pane .note-preview");
      const body = document.querySelector("#note-body-input");
      if (!preview || !body) return false;
      return Boolean(preview.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(previewBeforeBody).toBe(true);
    await expect(unsavedBar).toBeVisible();
    await expect(unsavedBar).toContainText("Unsaved note changes");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(bodyDisclosure).not.toHaveAttribute("open", "");
    await expect(
      page.locator(".note-preview").getByRole("heading", { name: "Tasks" }),
    ).toBeVisible();
    await expect(page.locator(".note-preview strong")).toHaveText("sage green");
    await expect(unsavedBar).toBeHidden();
    await expect(notifications(page).getByText("Note saved.")).toBeVisible();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Garden plan");
    await expect(page.getByRole("combobox", { name: "Evidence" })).toContainText("Opinion");
    await expect
      .poll(() => state.notes.find((note) => note.title === "Garden plan")?.epistemic)
      .toBe("opinion");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    const gardenCard = page.locator(".note-card").filter({ hasText: "Garden plan" });
    await expect(gardenCard).toBeVisible();
    await expect(gardenCard.locator(".note-epistemic")).toHaveText("Opinion");
    await page.reload();
    await expect(
      page.locator(".note-card").filter({ hasText: "Garden plan" }).locator(".note-epistemic"),
    ).toHaveText("Opinion");

    await page.getByRole("button", { name: "New note" }).click();
    await page.getByLabel("Note title", { exact: true }).fill("Bins schedule");
    await page.getByLabel("Tags", { exact: true }).fill("home");
    await page.getByLabel("Note body").fill("Bins go out on Tuesday.");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(notifications(page).getByText("Note saved.")).toBeVisible();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Bins schedule");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.locator(".note-card").filter({ hasText: "Bins schedule" })).toBeVisible();

    const search = page.getByRole("combobox", { name: "Search notes" });
    await search.fill("fence");
    await expect(page.locator(".note-card").filter({ hasText: "Garden plan" })).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Bins schedule" })).toHaveCount(0);
    await search.fill("");
    await expect(page.locator(".note-card").filter({ hasText: "Bins schedule" })).toBeVisible();

    await page.getByRole("button", { name: "Tags: All" }).click();
    await page.getByRole("menuitemradio", { name: "home", exact: true }).click();
    await expect(page.locator(".note-card").filter({ hasText: "Bins schedule" })).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Garden plan" })).toHaveCount(0);
    await page.getByRole("menuitemradio", { name: "All tags", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".note-card").filter({ hasText: "Garden plan" })).toBeVisible();
    await page.getByRole("button", { name: "Tags: All" }).click();
    await page.getByRole("menuitemradio", { name: "home", exact: true }).click();
    await expect(page.getByRole("button", { name: "Tags: home" })).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Bins schedule" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Tags: home" }).click();
    await page.getByRole("menuitemradio", { name: "All tags", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".note-card").filter({ hasText: "Garden plan" })).toBeVisible();

    await page.locator(".note-card").filter({ hasText: "Garden plan" }).click();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Garden plan");
    const existingBodyDisclosure = page.locator(".note-body-disclosure");
    await expect(existingBodyDisclosure).not.toHaveAttribute("open", "");
    await expect(
      page.locator(".note-preview").getByRole("heading", { name: "Tasks" }),
    ).toBeVisible();
    await expect(page.locator(".note-preview strong")).toHaveText("sage green");
    await expect(unsavedBar).toBeHidden();
    await page.locator(".note-body-disclosure .note-disclosure__summary").click();
    await expect(existingBodyDisclosure).toHaveAttribute("open", "");
    await page.getByLabel("Note title", { exact: true }).fill("Garden draft");
    await page.getByLabel("Note body").fill("## Draft tasks\n\n- Draft only item");
    await expect(
      page.locator(".note-preview").getByRole("heading", { name: "Draft tasks" }),
    ).toBeVisible();
    await expect(unsavedBar).toBeVisible();
    await unsavedBar.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Garden plan");
    await expect(existingBodyDisclosure).not.toHaveAttribute("open", "");
    await expect(unsavedBar).toBeHidden();
    await expect(
      page.locator(".note-preview").getByRole("heading", { name: "Tasks" }),
    ).toBeVisible();
    await expect(page.locator(".note-preview")).not.toContainText("Draft only item");
    await expect(page.locator(".note-preview strong")).toHaveText("sage green");
    await page.locator(".note-body-disclosure .note-disclosure__summary").click();
    await page.getByLabel("Note title", { exact: true }).fill("Garden tasks");
    await page.getByLabel("Note body").fill("## Tasks\n\n- Paint the fence\n- Water the herbs");
    await expect(unsavedBar).toBeVisible();
    await page.getByRole("button", { name: "Save note", exact: true }).click();
    await expect(unsavedBar).toBeHidden();
    await expect(notifications(page).getByText("Note saved.")).toBeVisible();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Garden tasks");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.locator(".note-card").filter({ hasText: "Garden tasks" })).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Garden plan" })).toHaveCount(0);
    await expect
      .poll(() => state.notes.find((note) => note.title === "Garden tasks")?.body)
      .toContain("Water the herbs");

    await page.locator(".note-card").filter({ hasText: "Garden tasks" }).click();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Garden tasks");
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await slideToConfirm(page, "Slide to delete permanently");
    await expect(notifications(page).getByText("Note deleted.")).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Garden tasks" })).toHaveCount(0);
    await expect(page.locator(".note-card").filter({ hasText: "Bins schedule" })).toBeVisible();
    await expect.poll(() => state.notes.map((note) => note.title)).toEqual(["Bins schedule"]);
  });

  test("saves a chat reply to notes with an editable draft", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState({
      replyText: "## Paint plan\n\nUse sage green paint on the fence.",
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("What paint for the fence?");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText(/Use sage green paint/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Save to notes" }).click();
    await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Paint plan");
    await expect(page.getByRole("textbox", { name: "Note body" })).toHaveValue(
      "## Paint plan\n\nUse sage green paint on the fence.",
    );
    await page.getByRole("textbox", { name: "Note title" }).fill("Fence paint");
    await page.getByRole("textbox", { name: "Tags" }).fill("garden");
    await expect(
      page.locator(".note-saved, .note-capture").getByRole("heading", { name: "Paint plan" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Saved to notes.")).toBeVisible();
    await expect
      .poll(() => state.notes.map((note) => ({ title: note.title, tags: note.tags })))
      .toEqual([{ title: "Fence paint", tags: ["garden"] }]);

    const chatUrl = page.url();
    await page.getByRole("link", { name: "Open notes" }).click();
    await expect(page).toHaveURL(/\/notes\?pane=note&id=/);
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Fence paint");
    await page.goto(chatUrl);
    await expect(page.getByText("Saved to notes.")).toBeVisible();
  });

  test("keeps captures in review until moved to a note or discarded", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Captures to review" })).toHaveCount(0);
    await page.getByRole("button", { name: "Capture", exact: true }).click();
    await expect(page.getByRole("heading", { name: "New capture" })).toBeVisible();
    await page.getByLabel("Page URL").fill("https://example.test/garden");
    await page.getByLabel("Title (optional)").fill("Garden article");
    await page.getByLabel("Tags", { exact: true }).fill("garden");
    await page
      .locator(".notes-editor-nav")
      .getByRole("button", { name: "Capture for review", exact: true })
      .click();
    await expect(notifications(page).getByText("Capture saved for review.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Review capture" })).toBeVisible();
    await expect.poll(() => state.notes).toHaveLength(0);
    await expect.poll(() => state.noteInbox.map((item) => item.title)).toEqual(["Garden article"]);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Captures to review" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Captures to review (1)" })).toBeVisible();
    const capturedCard = page.locator(".note-inbox .note-card").filter({
      hasText: "Garden article",
    });
    await expect(capturedCard).toBeVisible();
    await capturedCard.click();
    await expect(page.getByRole("heading", { name: "Review capture" })).toBeVisible();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Garden article");
    await expect(page.getByRole("link", { name: "example.test" })).toHaveAttribute(
      "href",
      "https://example.test/garden",
    );
    await expect(page.getByLabel("Note body")).toHaveValue(
      [
        "## Summary",
        "",
        "Captured page text from example.test.",
        "",
        "## Key points",
        "",
        "- Structured with headings and lists.",
        "",
        "## Benchmarks",
        "",
        "| Quant | Overall |",
        "| --- | --- |",
        "| UD-Q4_K_M | 0.953 |",
        "",
        "## Command",
        "",
        "```",
        "./llama.cpp/llama-server --model unsloth/Qwen4-35B-A3B-GGUF/UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf --temp 1.0",
        "```",
      ].join("\n"),
    );
    const inboxPreview = page.locator('.note-editor-pane section[aria-label="Capture preview"]');
    await expect(inboxPreview).toBeVisible();
    await expect(page.locator(".note-editor-pane details.note-disclosure")).toHaveCount(0);
    await expect(page.locator(".note-preview table")).toContainText("UD-Q4_K_M");
    await expect(page.locator(".note-preview pre")).toContainText(
      "--model unsloth/Qwen4-35B-A3B-GGUF/",
    );
    const previewOverflow = await page.locator(".note-preview").evaluate((preview) => {
      const pre = preview.querySelector("pre");
      return {
        previewScrollWidth: preview.scrollWidth,
        previewClientWidth: preview.clientWidth,
        preScrollWidth: pre?.scrollWidth ?? 0,
        preClientWidth: pre?.clientWidth ?? 0,
      };
    });
    expect(previewOverflow.previewScrollWidth).toBeLessThanOrEqual(
      previewOverflow.previewClientWidth + 1,
    );
    expect(previewOverflow.preScrollWidth).toBeGreaterThan(previewOverflow.preClientWidth);
    const previewWidthRatio = await page.locator(".note-preview").evaluate((preview) => {
      const form = preview.closest(".note-editor__form");
      if (!form) return 0;
      return preview.getBoundingClientRect().width / form.getBoundingClientRect().width;
    });
    expect(previewWidthRatio).toBeGreaterThan(0.9);
    await page
      .locator(".notes-editor-nav")
      .getByRole("button", { name: "Move to note", exact: true })
      .click();
    await expect(notifications(page).getByText("Capture moved to notes.")).toBeVisible();
    await expect.poll(() => state.noteInbox).toHaveLength(0);
    await expect
      .poll(() => state.notes.map((note) => note.sourceUrl))
      .toEqual(["https://example.test/garden"]);
    await expect(page.getByRole("heading", { name: "Edit note" })).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.locator(".note-card").filter({ hasText: "Garden article" })).toBeVisible();

    await page.getByRole("button", { name: "Capture", exact: true }).click();
    await page.getByRole("radio", { name: "Text" }).check();
    await page.getByLabel("Captured text").fill("Bins schedule\n\nBins go out on Tuesday.");
    await page.getByLabel("Tags", { exact: true }).fill("home");
    await page
      .locator(".notes-editor-nav")
      .getByRole("button", { name: "Capture for review", exact: true })
      .click();
    await expect(notifications(page).getByText("Capture saved for review.")).toBeVisible();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Bins schedule");
    await expect(page.getByLabel("Note body")).toHaveValue(
      "Bins schedule\n\nBins go out on Tuesday.",
    );
    await expect(page.getByRole("link", { name: "example.test" })).toHaveCount(0);
    await page.getByRole("button", { name: "Discard", exact: true }).click();
    await slideToConfirm(page, "Slide to discard capture");
    await expect(notifications(page).getByText("Capture discarded.")).toBeVisible();
    await expect.poll(() => state.noteInbox).toHaveLength(0);
    await expect.poll(() => state.notes.map((note) => note.title)).toEqual(["Garden article"]);
  });

  test("reviews note lifecycle, stale notes, and open contradictions", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const baseTime = "2026-12-18T12:00:00.000Z";
    const state = createMockApiState({
      notes: [
        {
          id: "note-green",
          title: "Garden fence color sage green",
          body: "Use sage green paint.",
          tags: ["garden"],
          sourceUrl: null,
          sourceMessageId: null,
          epistemic: null,
          status: "active",
          reviewBy: null,
          createdAt: baseTime,
          updatedAt: baseTime,
        },
        {
          id: "note-blue",
          title: "Garden fence color blue",
          body: "Use blue paint.",
          tags: ["garden"],
          sourceUrl: null,
          sourceMessageId: null,
          epistemic: null,
          status: "active",
          reviewBy: null,
          createdAt: baseTime,
          updatedAt: baseTime,
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes to review" })).toBeVisible();
    await expect(page.getByText("1 conflict")).toBeVisible();
    await expect(page.getByText("1 need review")).toBeVisible();
    const contradictionsPanel = page.locator(
      'section[aria-labelledby="note-contradictions-title"]',
    );
    await expect(
      contradictionsPanel.getByRole("heading", { name: "Conflicting notes" }),
    ).toBeVisible();
    const expandContradictions = contradictionsPanel.getByRole("button", {
      name: "Expand conflicting notes",
    });
    await expect(expandContradictions).toHaveAttribute("aria-expanded", "false");
    await expandContradictions.click();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Notes to review" })).toBeVisible();
    // Contradictions disclosure is not persisted across reloads; expand again.
    await contradictionsPanel.getByRole("button", { name: "Expand conflicting notes" }).click();
    await expect(
      contradictionsPanel.getByRole("button", { name: "Collapse conflicting notes" }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(contradictionsPanel.getByText("Conflict", { exact: true })).toBeVisible();
    await expect(
      contradictionsPanel.getByRole("button", { name: 'Open note "Garden fence color blue"' }),
    ).toBeVisible();
    await page.getByRole("button", { name: 'Archive note "Garden fence color blue"' }).click();
    const archiveDialog = page.getByRole("alertdialog");
    await expect(archiveDialog).toContainText('Archive "Garden fence color blue"?');
    await archiveDialog.getByRole("button", { name: "Archive note", exact: true }).click();
    await expect(
      notifications(page).getByText(
        'Archived "Garden fence color blue" and resolved the conflict.',
      ),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Conflicting notes" })).toHaveCount(0);
    await expect
      .poll(() => state.notes.find((note) => note.id === "note-blue")?.status)
      .toBe("archived");
    expect(state.notes.find((note) => note.id === "note-green")?.status).toBe("active");
    await expect(page.getByRole("heading", { name: "Notes to review" })).toHaveCount(0);

    await page.getByRole("button", { name: "New note" }).click();
    await page.getByLabel("Note title", { exact: true }).fill("Stale garden note");
    await chooseOption(page, "Status", "Stale");
    await setReviewDate(page, "2026-12-30");
    await page.getByLabel("Note body").fill("Review the garden beds.");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(notifications(page).getByText("Note saved.")).toBeVisible();
    await expect
      .poll(() => state.notes.find((note) => note.title === "Stale garden note"))
      .toMatchObject({
        status: "stale",
        reviewBy: "2026-12-30T00:00:00.000Z",
      });
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByText("1 review due")).toBeVisible();
    const staleCard = page.locator(".note-card").filter({ hasText: "Stale garden note" });
    await page.getByRole("radio", { name: "Stale", exact: true }).click();
    await expect(staleCard).toBeVisible();
    await expect(staleCard.locator(".note-status")).toHaveText("Stale");
    await page.getByRole("radio", { name: "All", exact: true }).click();
    const expandNotesReview = page.getByRole("button", { name: "Expand notes to review" });
    if (await expandNotesReview.isVisible().catch(() => false)) {
      await expandNotesReview.click();
    }
    await expect(page.getByRole("button", { name: 'Open note "Stale garden note"' })).toBeVisible();
    await page.getByRole("button", { name: 'Mark note reviewed "Stale garden note"' }).click();
    await expect(notifications(page).getByText("Note marked reviewed.")).toBeVisible();
    await expect
      .poll(() => state.notes.find((note) => note.title === "Stale garden note")?.status)
      .toBe("active");
    await expect(page.getByRole("heading", { name: "Notes to review" })).toHaveCount(0);
  });

  test("guards unsaved memory edits, capture drafts, and capture review edits", async ({
    page,
  }) => {
    const state = createMockApiState({
      memories: [
        {
          id: "memory-guarded",
          scope: "private",
          text: "The fence paint is sage green.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 1,
          reviewBy: "2027-06-15T12:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-17T12:00:00.000Z",
          updatedAt: "2026-12-17T12:00:00.000Z",
        },
      ],
      noteInbox: [
        {
          id: "00000000-0000-4000-8000-000000000501",
          title: "Review draft",
          body: "Captured body.",
          tags: ["home"],
          sourceUrl: null,
          epistemic: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/memory");
    const memoryCard = page
      .locator(".memory-card")
      .filter({ hasText: "The fence paint is sage green." });
    await memoryCard.getByRole("button", { name: /^Edit memory:/ }).click();
    const memoryEdit = page.locator(".memory-edit");
    await expect(memoryEdit.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await page.getByLabel("Edit memory text").fill("The fence paint is navy blue.");
    await expect(memoryEdit.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await memoryEdit.getByRole("button", { name: "Cancel", exact: true }).click();
    const discardMemory = page.getByRole("alertdialog");
    await expect(discardMemory).toContainText("Discard unsaved memory changes?");
    await expect(discardMemory).toContainText("Your edits will be lost.");
    await discardMemory.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Edit memory text")).toHaveValue("The fence paint is navy blue.");
    await memoryEdit.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
    await expect(page.getByLabel("Edit memory text")).toHaveCount(0);

    await page.goto("/notes");
    await page.getByRole("button", { name: "Capture", exact: true }).click();
    await page.getByLabel("Page URL").fill("https://example.test/garden");
    await page.getByRole("button", { name: "New note", exact: true }).click();
    const discardCapture = page.getByRole("alertdialog");
    await expect(discardCapture).toContainText("Discard this capture draft?");
    await expect(discardCapture).toContainText("What you entered will be lost.");
    await discardCapture.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Page URL")).toHaveValue("https://example.test/garden");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
    await expect(page.getByLabel("Page URL")).toHaveCount(0);

    await page.locator(".note-inbox .note-card").filter({ hasText: "Review draft" }).click();
    await expect(page.getByRole("heading", { name: "Review capture" })).toBeVisible();
    await page.getByLabel("Note title", { exact: true }).fill("Review draft changed");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    const discardReview = page.getByRole("alertdialog");
    await expect(discardReview).toContainText("Discard unsaved capture review changes?");
    await expect(discardReview).toContainText("Your edits will be lost.");
    await discardReview.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue(
      "Review draft changed",
    );
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
    await expect(page.getByRole("heading", { name: "Review capture" })).toHaveCount(0);
  });

  test("guards dirty notes against browser Back", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    // Link navigation (not goto) so Back is a same-document POP the blocker can intercept.
    await page.locator(".side-rail").getByRole("link", { name: "Notes" }).click();
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "New note" }).click();
    await page.getByLabel("Note title", { exact: true }).fill("Back guard draft");

    await page.goBack();
    const discardDialog = page.getByRole("alertdialog");
    await expect(discardDialog).toContainText("Discard unsaved note changes?");
    await expect(page).toHaveURL(/\/notes\?pane=new$/);
    await discardDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/notes\?pane=new$/);
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Back guard draft");

    await page.goBack();
    await expect(page.getByRole("alertdialog")).toContainText("Discard unsaved note changes?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.locator(".note-editor-pane")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
    expect(state.notes.map((note) => note.title)).not.toContain("Back guard draft");

    await page.goForward();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("");
    await page.getByLabel("Note title", { exact: true }).fill("Back guard draft");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Discard unsaved note changes?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Back guard draft");

    await page.locator(".side-rail").getByRole("link", { name: "Chat" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Leave this page?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Back guard draft");

    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.locator(".note-editor-pane")).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
  });

  test("runs incognito chats without saving history or memory traces", async ({ page }) => {
    const state = createMockApiState({
      replyText: "Replied without saved sources.",
      memoryCitations: [
        {
          id: "memory-1",
          index: 1,
          kind: "memory",
          title: "The garden fence paint is sage green.",
          meta: "Review by 2027-06-17",
        },
      ],
      toolEvents: [
        {
          toolCallId: "call-memory-search",
          toolName: "memory_search",
          args: { query: "garden fence paint" },
          output: "Account memory results",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/");
    await page.getByRole("button", { name: "Show chat tools" }).click();
    const startToggle = page.getByRole("button", { name: "Start incognito chat" });
    await expect(startToggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".privacy-badge")).toHaveCount(0);
    await startToggle.click();
    const toggle = page.getByRole("button", { name: "Turn off incognito chat" });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".composer__active-modes")).toContainText("Incognito on");
    await expect(page.locator(".privacy-badge")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Start an incognito chat" })).toBeVisible();
    await expect(page.getByText("On. Not saved in history, memory, or notes.")).toBeVisible();
    await expect(page.getByText("Off for this chat.")).toBeVisible();

    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Private question");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Replied without saved sources.")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("conversation")).toBeNull();
    await expect(page.locator(".privacy-badge")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Sources used in this answer" })).toHaveCount(0);
    await expect(page.locator(".tool-steps")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remember this" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save to notes" })).toHaveCount(0);
    await expect(page.locator(".source-row--memory")).toHaveCount(0);

    await page.getByRole("button", { name: "History" }).click();
    const dialog = page.getByRole("dialog", { name: "Conversation history" });
    await expect(dialog).toBeVisible();
    expect(
      await dialog
        .locator(".history-panel")
        .evaluate((panel) => getComputedStyle(panel, "::before").content),
    ).toBe("none");
    await expect(dialog.getByText("No conversations yet. Start a new chat.")).toBeVisible();
    await dialog.getByRole("button", { name: "Close history" }).click();

    await page.getByRole("button", { name: "Turn off incognito chat" }).click();
    await expect(page.getByRole("button", { name: "Start incognito chat" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(page.locator(".composer__active-modes")).toHaveCount(0);
    await expect(page.locator(".privacy-badge")).toHaveCount(0);
    await expect(page.locator(".topbar")).not.toContainText("Private");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await expect.poll(() => state.conversations.length).toBe(0);
  });

  test("manages credentials, passkeys, sessions, and invites in settings", async ({ page }) => {
    const state = createMockApiState();
    state.passkeys.push({
      id: "00000000-0000-4000-8000-000000000302",
      userId: "user-1",
      name: "Phone passkey",
      publicKey: "test-public-key",
      credentialID: "test-credential-2",
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
      transports: "internal",
      createdAt: "2026-12-16T09:10:00.000Z",
      updatedAt: "2026-12-16T09:10:00.000Z",
    });
    state.sessions.push(
      {
        id: "session-2",
        userId: "user-1",
        token: "other-session",
        expiresAt: "2027-01-01T00:00:00.000Z",
        createdAt: "2026-12-16T09:20:00.000Z",
        updatedAt: "2026-12-16T09:20:00.000Z",
        ipAddress: "127.0.0.1",
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
      },
      {
        id: "session-3",
        userId: "user-1",
        token: "same-device-session",
        expiresAt: "2027-01-01T00:00:00.000Z",
        createdAt: "2026-12-16T09:30:00.000Z",
        updatedAt: "2026-12-16T09:30:00.000Z",
        ipAddress: "127.0.0.1",
        userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0",
      },
    );
    await installMockApi(page, state);

    await page.goto("/settings");
    await showSettingsSection(page, "Access");
    await expect(page.getByRole("heading", { name: "Passkeys" })).toBeVisible();

    const passkeysPanel = page.locator('section[aria-labelledby="passkeys-title"]');
    await expect(passkeysPanel.getByText("Laptop passkey")).toBeVisible();
    await expect(passkeysPanel.getByText("Phone passkey")).toBeVisible();
    const phonePasskey = passkeysPanel
      .locator(".settings-item")
      .filter({ hasText: "Phone passkey" });
    await phonePasskey.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await expect(passkeysPanel.getByText("Phone passkey")).toHaveCount(0);
    await expect(
      passkeysPanel.getByText("Add another passkey before removing this one."),
    ).toBeVisible();

    const recoveryPanel = page.locator('section[aria-labelledby="recovery-title"]');
    await recoveryPanel.getByRole("button", { name: "Generate recovery codes" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Generate codes" }).click();
    await expect(recoveryPanel.getByText("AAAA-BBBB-CCCC")).toBeVisible();
    await expect(recoveryPanel.getByText("Save these codes in a safe place.")).toBeVisible();
    await recoveryPanel.getByRole("button", { name: "Select all codes" }).click();
    await expect(recoveryPanel.getByText("All codes selected. Copy them now.")).toBeVisible();
    const savedCodes = recoveryPanel.getByRole("checkbox", {
      name: "I saved these codes in a safe place.",
    });
    await expect(savedCodes).not.toBeChecked();
    await savedCodes.check();
    await expect(savedCodes).toBeChecked();

    await showSettingsSection(page, "Providers");
    const providerPanel = page.locator('section[aria-labelledby="provider-title"]');
    await expect(providerPanel.getByText("No provider credentials saved yet.")).toBeVisible();
    await expect(page.locator('[data-slot="toast-region"][popover]')).toHaveCount(0);
    await providerPanel.getByLabel("Provider", { exact: true }).fill("opencode-go");
    await providerPanel.getByLabel("API key", { exact: true }).fill("sk-test-secret-1234");
    await providerPanel.getByRole("button", { name: "Save credential" }).click();
    await expect(
      providerPanel.locator(".settings-item").filter({ hasText: "opencode-go" }),
    ).toBeVisible();
    await expect(providerPanel.getByText("•••• 1234")).toBeVisible();
    await expect(providerPanel.getByText("Key version 1")).toBeVisible();
    await expect(providerPanel.getByLabel("API key", { exact: true })).toHaveValue("");
    expect(
      await page.evaluate(
        () => `${JSON.stringify(window.localStorage)}${JSON.stringify(window.sessionStorage)}`,
      ),
    ).not.toContain("sk-test-secret-1234");
    await providerPanel.getByRole("button", { name: "Test", exact: true }).click();
    await expect(
      providerPanel.getByText(/Test passed for opencode-go ending in 1234/),
    ).toBeVisible();
    await providerPanel.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await expect(providerPanel.getByText("No provider credentials saved yet.")).toBeVisible();

    const usagePanel = page.locator('section[aria-labelledby="usage-title"]');
    await expect(
      usagePanel.locator(".settings-list").first().getByText("160 total tokens"),
    ).toBeVisible();
    await expect(usagePanel.getByText("40 tokens remain under the monthly cap.")).toBeVisible();
    await expect(
      usagePanel.getByText("Monthly cap for all providers", { exact: true }),
    ).toBeVisible();
    const providerItems = usagePanel.locator(".settings-subsection .settings-item");
    await expect(providerItems.filter({ hasText: "opencode-go" })).toContainText("100 cap");
    await expect(providerItems.filter({ hasText: "opencode-go" })).toContainText(
      "Monthly cap reached for this provider.",
    );
    await expect(providerItems.filter({ hasText: "opencode-zen" })).toContainText("200 remaining");

    await showSettingsSection(page, "Access");
    const invitesPanel = page.locator('section[aria-labelledby="invites-title"]');
    await invitesPanel.getByLabel("Name (optional)").fill("Friend");
    await invitesPanel.getByLabel("Email", { exact: true }).fill("friend@example.test");
    await invitesPanel.getByRole("button", { name: "Create invite link" }).click();
    await expect(invitesPanel.getByLabel("Invite link")).toHaveValue(
      /\/onboarding\?invite=invite-token-1$/,
    );
    await expect(invitesPanel.getByText("Invite created for friend@example.test.")).toBeVisible();
    await expect(invitesPanel.getByText(/Refrisson does not send email\./).first()).toBeVisible();
    await expect(
      invitesPanel.getByText("One-time invite link for friend@example.test"),
    ).toBeVisible();
    await expect(invitesPanel.getByText("Friend · friend@example.test")).toBeVisible();
    await invitesPanel.getByRole("button", { name: "Dismiss link" }).click();
    await expect(invitesPanel.getByLabel("Invite link")).toHaveCount(0);
    await expect(invitesPanel.getByText("Invite created for friend@example.test.")).toHaveCount(0);
    await expect(invitesPanel.getByText("Friend · friend@example.test")).toBeVisible();

    const sessionsPanel = page.locator('section[aria-labelledby="sessions-title"]');
    await expect(sessionsPanel.getByText("This device")).toBeVisible();
    await expect(sessionsPanel.getByText("Firefox on Linux")).toHaveCount(1);
    await expect(sessionsPanel.getByText("2 sessions", { exact: true })).toBeVisible();
    await expect(
      sessionsPanel.getByRole("button", { name: "Revoke 1 other session" }),
    ).toBeVisible();
    await expect(sessionsPanel.getByText("Safari on iOS")).toBeVisible();
    const otherSession = sessionsPanel
      .locator(".settings-item")
      .filter({ hasText: "Safari on iOS" });
    await otherSession.getByRole("button", { name: "Revoke", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
    await expect(sessionsPanel.getByText("Safari on iOS")).toHaveCount(0);
    await sessionsPanel.getByRole("button", { name: "Revoke 1 other session" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
    await expect(sessionsPanel.getByText("Session revoked.")).toBeVisible();
    await expect(sessionsPanel.getByText("Firefox on Linux")).toBeVisible();

    const baseAuditTime = Date.parse("2026-12-16T09:00:00.000Z");
    for (let index = 0; index < 35; index += 1) {
      state.auditEvents.push({
        id: `audit-extra-${index}`,
        action: "credential.added",
        targetType: "provider_credential",
        targetId: `credential-${index}`,
        metadata: { provider: "opencode-go" },
        createdAt: new Date(baseAuditTime + index * 1000).toISOString(),
      });
    }
    await showSettingsSection(page, "Data");
    const auditPanel = page.locator('section[aria-labelledby="audit-log-title"]');
    await auditPanel.getByRole("button", { name: "Expand audit log" }).click();
    await expect(auditPanel.getByText("Signed in")).toBeVisible();
    const auditLayout = await auditPanel.evaluate((panel) => {
      const scroll = panel.querySelector(".audit-log__scroll");
      const footer = panel.querySelector(".audit-log__footer");
      if (!scroll || !footer) return null;
      const scrollRect = scroll.getBoundingClientRect();
      const footerRect = footer.getBoundingClientRect();
      return {
        overflowY: getComputedStyle(scroll).overflowY,
        clientHeight: scroll.clientHeight,
        scrollHeight: scroll.scrollHeight,
        footerGap: footerRect.top - scrollRect.bottom,
      };
    });
    expect(auditLayout?.overflowY).toBe("auto");
    expect(auditLayout?.scrollHeight ?? 0).toBeGreaterThan(auditLayout?.clientHeight ?? 0);
    expect(auditLayout?.footerGap ?? 0).toBeGreaterThanOrEqual(10);
    await auditPanel.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(auditPanel.getByText("Signed in")).toBeVisible();

    const dataPanel = page.locator('section[aria-labelledby="data-export-title"]');
    await expect(dataPanel.getByRole("button", { name: "Memories (JSON)" })).toBeVisible();
    await expect(dataPanel.getByRole("button", { name: "Memories (Markdown)" })).toBeVisible();
    await expect(dataPanel.getByRole("button", { name: "Full account export" })).toBeVisible();
    await expect(dataPanel.getByRole("button", { name: "Import memories file" })).toBeVisible();
  });

  test("edits profile, timezone, install guide, and privacy", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/settings");
    const profilePanel = page.locator('section[aria-labelledby="profile-title"]');
    await expect(profilePanel.getByRole("heading", { name: "Profile" })).toBeVisible();
    await expect(profilePanel.getByLabel("Display name")).toHaveValue("Person");
    await expect(profilePanel.getByLabel("Email", { exact: true })).toHaveValue(
      "person@example.test",
    );
    await expect(page.locator('section[aria-labelledby="notifications-title"]')).toHaveCount(0);
    await profilePanel.getByLabel("Display name").fill("Sam");
    await expect(profilePanel.getByRole("combobox", { name: "Time zone" })).toBeVisible();
    await profilePanel.getByLabel("Search time zones").fill("amsterdam");
    await chooseOption(page, "Time zone", "Europe/Amsterdam");
    await profilePanel.getByRole("button", { name: "Save profile" }).click();
    await expect(profilePanel.getByText("Profile saved.")).toBeVisible();
    expect(state.settings.name).toBe("Sam");
    expect(state.settings.timezone).toBe("Europe/Amsterdam");
    await profilePanel.getByLabel("Display name").fill("Sammy");
    await expect(profilePanel.getByText("Profile saved.")).toHaveCount(0);
    await profilePanel.getByLabel("Display name").fill("Sam");
    await profilePanel.getByRole("button", { name: "Save profile" }).click();
    await expect(profilePanel.getByText("Profile saved.")).toBeVisible();
    await showSettingsSection(page, "Access");
    await expect(page.locator(".account-identity").getByText("Sam")).toBeVisible();
    await showSettingsSection(page, "General");

    await page.reload();
    await expect(profilePanel.getByLabel("Display name")).toHaveValue("Sam");
    await expect(profilePanel.getByRole("combobox", { name: "Time zone" })).toContainText(
      "Europe/Amsterdam",
    );

    const installPanel = page.locator('section[aria-labelledby="install-title"]');
    await expect(installPanel.getByRole("heading", { name: "Install guide" })).toBeVisible();
    await expect(
      installPanel.getByText("Open Refrisson in a browser tab over HTTPS."),
    ).toBeVisible();
    await expect(
      installPanel.getByText(
        "Installed apps run as a standalone app, keep the offline app shell, remember the standalone controls, and add shortcuts for New chat, Notes, and Memory.",
      ),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    const privacyPanel = page.locator('section[aria-labelledby="privacy-title"]');
    await privacyPanel.getByRole("link", { name: "Read privacy details" }).click();
    await expect(page).toHaveURL(/\/settings\/privacy$/);
    await expect(page.getByRole("heading", { name: "Data on this instance" })).toBeVisible();
    await expect(
      page.getByText("Incognito chats stay in server memory for a short time."),
    ).toBeVisible();
    await expect(
      page.getByText("Prompts and replies still go to your model provider."),
    ).toBeVisible();
    await expect(page.getByText("Chat drafts can contain text you typed.")).toBeVisible();
    await expect(page.getByText("Refrisson has no analytics or telemetry.")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.getByRole("link", { name: "Back to settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.locator('section[aria-labelledby="profile-title"]')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });

  test("downloads exports with loading and error states and confirms memory imports", async ({
    page,
  }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    await page.goto("/settings");
    await showSettingsSection(page, "Data");
    const dataPanel = page.locator('section[aria-labelledby="data-export-title"]');
    const memoriesItem = dataPanel
      .locator(".settings-item")
      .filter({ hasText: "Memories" })
      .first();
    const accountItem = dataPanel
      .locator(".settings-item")
      .filter({ hasText: "Full account archive" });

    state.exportDelayMs = 250;
    const jsonDownload = page.waitForEvent("download");
    await dataPanel.getByRole("button", { name: "Memories (JSON)" }).click();
    await expect(dataPanel.getByRole("button", { name: "Exporting…" })).toBeVisible();
    const download = await jsonDownload;
    expect(download.suggestedFilename()).toBe("memories.json");
    await expect(memoriesItem.getByText("Memories (JSON) downloaded.")).toBeVisible();
    state.exportDelayMs = 0;

    const markdownDownload = page.waitForEvent("download");
    await dataPanel.getByRole("button", { name: "Memories (Markdown)" }).click();
    const markdown = await markdownDownload;
    expect(markdown.suggestedFilename()).toBe("memories.md");
    await expect(memoriesItem.getByText("Memories (Markdown) downloaded.")).toBeVisible();

    state.exportError = "The export could not be created.";
    await dataPanel.getByRole("button", { name: "Full account export" }).click();
    await expect(accountItem.getByRole("alert")).toContainText("The export could not be created.");
    state.exportError = null;

    const fileInput = dataPanel.locator('input[type="file"]');
    const memoriesExport = JSON.stringify({
      format: "refrisson-memory-export-v1",
      memories: [{ text: "The fence paint is sage green." }],
    });
    await fileInput.setInputFiles({
      name: "memories.json",
      mimeType: "application/json",
      buffer: Buffer.from(memoriesExport),
    });
    await expect(dataPanel.getByText("memories.json")).toBeVisible();
    await expect(
      dataPanel.getByText("Importing adds memories from this file. Existing memories are skipped."),
    ).toBeVisible();
    await expect(dataPanel.getByRole("button", { name: "Import memories file" })).toBeDisabled();
    await dataPanel.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dataPanel.getByRole("button", { name: "Confirm import" })).toHaveCount(0);
    await expect(dataPanel.getByRole("button", { name: "Import memories file" })).toBeEnabled();

    await fileInput.setInputFiles({
      name: "memories.json",
      mimeType: "application/json",
      buffer: Buffer.from(memoriesExport),
    });
    await dataPanel.getByRole("button", { name: "Confirm import" }).click();
    await expect(dataPanel.getByText("Imported 1 memory.")).toBeVisible();
    await expect(dataPanel.getByRole("button", { name: "Confirm import" })).toHaveCount(0);
    await expect(dataPanel.getByRole("button", { name: "Import memories file" })).toBeEnabled();
  });

  test("sets a default model in settings and swaps it for one chat conversation", async ({
    page,
  }) => {
    const state = createMockApiState();
    state.credentials = [
      {
        id: "00000000-0000-4000-8000-000000000401",
        provider: "opencode",
        lastFour: "1234",
        algorithm: "aes-256-gcm",
        keyVersion: 1,
        createdAt: "2026-12-16T09:00:00.000Z",
        lastUsedAt: null,
      },
      {
        id: "00000000-0000-4000-8000-000000000402",
        provider: "opencode-go",
        lastFour: "5678",
        algorithm: "aes-256-gcm",
        keyVersion: 1,
        createdAt: "2026-12-16T09:00:00.000Z",
        lastUsedAt: null,
      },
    ];
    await installMockApi(page, state);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/settings");
    await showSettingsSection(page, "Providers");
    const modelPanel = page.locator('section[aria-labelledby="default-model-title"]');
    await expect(modelPanel.getByRole("heading", { name: "Default model" })).toBeVisible();
    await expect(modelPanel.getByRole("combobox", { name: "Default provider" })).toContainText(
      "OpenCode Go",
    );
    await chooseOption(page, "Default provider", "OpenCode Zen (opencode)");
    await chooseOption(page, "Default model", "Claude Haiku 4.5");
    await chooseOption(page, "Thinking level", "High");
    await modelPanel.getByRole("button", { name: "Save default model" }).click();
    await expect(modelPanel.getByText("Default model saved.")).toBeVisible();
    expect(state.settings.defaultProvider).toBe("opencode");
    expect(state.settings.defaultModel).toBe("claude-haiku-4-5");
    expect(state.settings.thinkingLevel).toBe("high");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.reload();
    await showSettingsSection(page, "Providers");
    await expect(modelPanel.getByRole("combobox", { name: "Default provider" })).toContainText(
      "OpenCode Zen",
    );
    await expect(modelPanel.getByRole("combobox", { name: "Default model" })).toContainText(
      "Claude Haiku 4.5",
    );
    await expect(modelPanel.locator(".model-details")).toContainText("200K tokens");
    await expect(modelPanel.locator(".model-details")).toContainText("$1");
    await expect(modelPanel.locator(".model-details")).toContainText("$5");

    const catalogPanel = page.locator('section[aria-labelledby="model-catalog-title"]');
    await expect(catalogPanel.getByRole("heading", { name: "Model catalog" })).toBeVisible();
    await catalogPanel.getByLabel("Filter models").fill("deepseek");
    await expect(catalogPanel.locator(".model-catalog-row")).toHaveCount(2);
    await catalogPanel
      .getByRole("button", { name: "Add DeepSeek V4.1 Flash to favorites" })
      .click();
    await expect(
      catalogPanel.getByRole("button", { name: "Remove DeepSeek V4.1 Flash from favorites" }),
    ).toBeVisible();
    await catalogPanel.getByLabel("Filter models").fill("no-such-model");
    await expect(catalogPanel.locator(".model-catalog-row")).toHaveCount(0);
    await catalogPanel.getByLabel("Filter models").fill("");
    await chooseOption(page, "Sort by", "Lowest input price");
    await expect(catalogPanel.locator(".model-catalog-row__name").first()).toHaveText(
      "GLM-5.3 Flash",
    );
    await chooseOption(page, "Catalog provider", "OpenCode Zen (opencode)");
    await expect(catalogPanel.locator(".model-catalog-row")).toHaveCount(1);

    await page.goto("/");
    await expect(page.locator(".model-chip")).toHaveText("claude-haiku-4-5");
    const showTools = page.getByRole("button", { name: "Show chat tools" });
    if (await showTools.isVisible()) await showTools.click();
    await expect(page.getByRole("button", { name: /Change thinking level/ })).toHaveText("High");
    await page.getByRole("button", { name: /Change chat model/ }).click();
    await expect(page.getByRole("menuitemradio", { name: /^Account default/ })).toBeVisible();
    await expect(page.getByRole("menuitemradio", { name: /^DeepSeek V4\.1 Flash/ })).toHaveCount(1);
    const providerToggle = page.getByRole("menuitem", { name: /OpenCode Go/ });
    await expect(providerToggle).toHaveAttribute("aria-expanded", "false");
    await providerToggle.click();
    await expect(providerToggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("menuitemradio", { name: /^DeepSeek V4\.1 Flash/ })).toHaveCount(2);
    const menuScroll = page.locator(".model-menu__scroll");
    const menuBox = await menuScroll.boundingBox();
    if (!menuBox) throw new Error("Missing model menu scroll box");
    expect(
      await menuScroll.evaluate((element) => element.scrollHeight > element.clientHeight),
    ).toBe(true);
    await page.mouse.move(menuBox.x + menuBox.width / 2, menuBox.y + menuBox.height / 2);
    await page.mouse.wheel(0, 260);
    await expect.poll(() => menuScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await menuScroll.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(
      page
        .locator(".model-menu")
        .getByText(/1M context · \$0\.15 in \/ \$0\.6 out \/1M/)
        .first(),
    ).toBeVisible();
    const overrideOption = page
      .getByRole("menuitemradio", {
        name: /DeepSeek V4\.1 Flash/,
      })
      .first();
    await overrideOption.scrollIntoViewIfNeeded();
    await overrideOption.click();
    await expect(overrideOption).toBeHidden();
    await expect(page.locator(".model-chip")).toHaveText("deepseek-v4.1-flash");
    await page.getByRole("button", { name: /Change thinking level/ }).click();
    await page.getByRole("menuitemradio", { name: "Extra high", exact: true }).click();
    await expect(page.getByRole("button", { name: /Change thinking level/ })).toHaveText(
      "Extra high",
    );

    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Use the override model");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Here is a plan.")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".model-chip")).toHaveText("deepseek-v4.1-flash");
    await expect(page.getByRole("button", { name: /Chat context/ })).toBeVisible();

    const conversation = state.conversations[0];
    expect(conversation).toMatchObject({
      provider: "opencode-go",
      model: "deepseek-v4.1-flash",
      thinkingLevel: "xhigh",
    });
    const assistant = conversation
      ? state.messages[conversation.id]?.find((message) => message.role === "assistant")
      : undefined;
    expect(assistant?.model).toBe("opencode-go/deepseek-v4.1-flash");

    await page.reload();
    await expect(page.locator(".model-chip")).toHaveText("deepseek-v4.1-flash");
    await expect(page.getByRole("button", { name: /Change thinking level/ })).toHaveText(
      "Extra high",
    );
    await page.getByRole("button", { name: /Change thinking level/ }).click();
    await page.getByRole("menuitemradio", { name: "Low", exact: true }).click();
    await expect(page.getByRole("button", { name: /Change thinking level/ })).toHaveText("Low");
    expect(conversation?.thinkingLevel).toBe("low");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.goto("/settings");
    await showSettingsSection(page, "Providers");
    await expect(modelPanel.getByRole("combobox", { name: "Default model" })).toContainText(
      "Claude Haiku 4.5",
    );
    expect(state.settings.defaultProvider).toBe("opencode");
    expect(state.settings.defaultModel).toBe("claude-haiku-4-5");

    await page.goto("/");
    await expect(page.locator(".message-row--assistant").last()).toContainText("Here is a plan.");
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.locator(".model-chip")).toHaveText("claude-haiku-4-5");
    await page.setViewportSize({ width: 1280, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });

  test("runs model checks from settings and warns about token use", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/settings");
    await showSettingsSection(page, "Providers");
    const panel = page.locator('section[aria-labelledby="model-checks-title"]');
    await expect(panel.getByText("Add a saved provider credential above")).toBeVisible();

    state.credentials = [
      {
        id: "00000000-0000-4000-8000-000000000401",
        provider: "opencode-go",
        lastFour: "1234",
        algorithm: "aes-256-gcm",
        keyVersion: 1,
        createdAt: "2026-12-16T09:00:00.000Z",
        lastUsedAt: null,
      },
    ];
    await page.reload();
    await showSettingsSection(page, "Providers");

    await expect(
      panel.getByRole("combobox", { name: "Check provider", exact: true }),
    ).toContainText("OpenCode Go");
    await expect(panel.getByRole("combobox", { name: "Check model", exact: true })).toContainText(
      "DeepSeek V4.1 Flash",
    );
    await expect(panel.getByRole("note")).toContainText("tokens");
    await chooseOption(page, "Check model", "DeepSeek V4 Pro");
    await chooseOption(page, "Check thinking level", "High");
    await panel.getByRole("button", { name: "Run model checks" }).click();

    await expect(panel.getByText("6 of 6 checks passed")).toBeVisible();
    await expect(panel.locator(".model-check")).toHaveCount(6);
    await expect(panel.locator(".model-check__badge")).toHaveCount(6);
    await expect(panel.locator(".model-check__badge").first()).toHaveText("Pass");
    await expect(panel.getByText("180 tokens")).toBeVisible();
    await panel.locator(".model-check__response summary").first().click();
    await expect(panel.locator(".model-check__response pre").first()).toContainText(
      "Fixture response",
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });

  test("styles failed model checks with the danger color", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("refrisson.theme", "light");
    });
    const state = createMockApiState({
      modelCheckFailure: true,
      credentials: [
        {
          id: "00000000-0000-4000-8000-000000000402",
          provider: "opencode-go",
          lastFour: "1234",
          algorithm: "aes-256-gcm",
          keyVersion: 1,
          createdAt: "2026-12-16T09:00:00.000Z",
          lastUsedAt: null,
        },
      ],
    });
    await installMockApi(page, state);
    await page.goto("/settings");
    await showSettingsSection(page, "Providers");
    const panel = page.locator('section[aria-labelledby="model-checks-title"]');
    await panel.getByRole("button", { name: "Run model checks" }).click();
    await expect(panel.getByText("5 of 6 checks passed")).toBeVisible();
    const failed = panel.locator(".model-check__badge--fail");
    await expect(failed).toHaveText("Fail");
    await expect(failed).toHaveCSS("color", "rgb(179, 38, 30)");
    const passColor = await panel
      .locator(".model-check__badge--pass")
      .first()
      .evaluate((element) => getComputedStyle(element).color);
    const failColor = await failed.evaluate((element) => getComputedStyle(element).color);
    expect(failColor).not.toBe(passColor);
  });

  test("shows chat context usage, model pricing, and compacts a conversation", async ({ page }) => {
    const state = createMockApiState();
    const conversation = addMockConversation(state, "Context test");
    conversation.provider = "opencode-go";
    conversation.model = "deepseek-v4-pro";
    conversation.contextTokens = 125_000;
    conversation.contextWindow = 1_000_000;
    state.credentials = [
      {
        id: "00000000-0000-4000-8000-000000000401",
        provider: "opencode-go",
        lastFour: "1234",
        algorithm: "aes-256-gcm",
        keyVersion: 1,
        createdAt: "2026-12-16T09:00:00.000Z",
        lastUsedAt: null,
      },
    ];
    const base = Date.parse("2026-12-16T10:00:00.000Z");
    state.messages[conversation.id] = Array.from({ length: 8 }, (_, index) => ({
      id: `context-message-${index + 1}`,
      conversationId: conversation.id,
      role: index % 2 === 0 ? "user" : "assistant",
      content: `Context message ${index + 1}`,
      status: "complete",
      model: index % 2 === 0 ? null : "opencode-go/deepseek-v4-pro",
      sequence: index + 1,
      citations: [],
      feedback: null,
      createdAt: new Date(base + index * 1000).toISOString(),
      updatedAt: new Date(base + index * 1000).toISOString(),
    }));
    await installMockApi(page, state);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto(`/?conversation=${encodeURIComponent(conversation.id)}`);
    await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
    const showTools = page.getByRole("button", { name: "Show chat tools" });
    if (await showTools.isVisible()) await showTools.click();
    const contextChip = page.getByRole("button", { name: /Chat context/ });
    await expect(contextChip).toContainText("13% used");
    await contextChip.click();
    await expect(page.getByRole("heading", { name: "Chat context" })).toBeVisible();
    await expect(page.getByText("125K of 1M tokens used (13%).")).toBeVisible();
    await expect(
      page.locator(".context-popover").getByText(/\$0\.66 in \/ \$1\.98 out \/1M/),
    ).toBeVisible();
    await expect(
      page.locator(".context-popover").getByRole("button", { name: "Close" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.getByRole("button", { name: "Compact context" }).click();
    await expect(page.getByText("Older messages were combined into a summary.")).toBeVisible();
    await expect(contextChip).toContainText("Summarized");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Chat context" })).toBeHidden();

    await page.reload();
    const reloadTools = page.getByRole("button", { name: "Show chat tools" });
    if (await reloadTools.isVisible()) await reloadTools.click();
    await expect(
      page.getByRole("button", { name: /Chat context usage, Summarized/ }),
    ).toBeVisible();
    expect(conversation.compacted).toBe(true);
    expect(conversation.contextTokens).toBeNull();
  });

  test("signs out from settings and clears local data", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/settings");
    await showSettingsSection(page, "Access");
    await expect(page.getByText("person@example.test")).toBeVisible();
    await page.evaluate(() => window.localStorage.setItem("refrisson.test", "1"));
    await page.getByRole("button", { name: "Sign out" }).click();

    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(await page.evaluate(() => window.localStorage.getItem("refrisson.test"))).toBeNull();
  });

  test("deletes the account from settings after slide confirmation", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/settings");
    await showSettingsSection(page, "Data");
    const deletePanel = page.locator('section[aria-labelledby="delete-account-title"]');
    await deletePanel.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(state.signedIn).toBe(true);

    await page.evaluate(() => window.localStorage.setItem("refrisson.delete-test", "1"));
    await deletePanel.getByRole("button", { name: "Delete account" }).click();
    await slideToConfirm(page, "Slide to delete account permanently");

    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(state.signedIn).toBe(false);
    expect(
      await page.evaluate(() => window.localStorage.getItem("refrisson.delete-test")),
    ).toBeNull();
  });

  test("switches theme and solid surfaces from appearance controls", async ({ page }) => {
    await installMockApi(page, createMockApiState());
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();

    const dark = page.getByRole("radio", { name: "Dark", exact: true });
    await dark.click();
    await expect(dark).toHaveAttribute("aria-checked", "true");
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("refrisson.theme")))
      .toBe("dark");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .toBe("dark");

    const solid = page.getByRole("switch", { name: "Use solid surfaces" });
    await solid.click();
    await expect(solid).toHaveAttribute("aria-checked", "true");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.transparency))
      .toBe("solid");

    await page.getByRole("radio", { name: "Light", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .toBe("light");
  });
});

test("app shell loads offline after the service worker is ready", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Refrisson").first()).toBeVisible();
  await expect(
    page.getByText(
      /Offline\. (Drafts work; saved data needs a connection\.|Setup and sign-in need a connection\.)/,
    ),
  ).toBeVisible();
  await context.setOffline(false);
});

test.describe("desktop shell", () => {
  test.use({ serviceWorkers: "block" });

  test("collapses and restores the desktop sidebar", async ({ page }) => {
    await installMockApi(page, createMockApiState());

    await page.goto("/");
    const rail = page.locator(".side-rail");
    await expect(rail).toBeVisible();
    const expandedWidth = await rail.evaluate((element) => element.getBoundingClientRect().width);

    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await expect(page.locator(".side-brand__name")).toBeHidden();
    const memoryLink = page.getByRole("link", { name: "Memory", exact: true });
    await expect(memoryLink).toBeVisible();
    await expect(memoryLink).toHaveAttribute("title", "Memory");
    await expect
      .poll(async () => rail.evaluate((element) => element.getBoundingClientRect().width))
      .toBeLessThan(expandedWidth - 100);

    await page.reload();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
    await expect(page.locator(".side-brand__name")).toBeVisible();
  });
});
