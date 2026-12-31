import { expect, type Page, test } from "@playwright/test";
import { addMockConversation, createMockApiState, installMockApi } from "./mockApi";

const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  "input:not([type='hidden'])",
  "select",
  "textarea",
  "[role='button']",
  "[role='switch']",
  "[role='tab']",
  "[role='radio']",
  "[role='menuitem']",
  "[role='menuitemradio']",
  "[role='slider']",
  "[role='combobox']",
  "[role='option']",
].join(", ");

interface TargetIssue {
  tag: string;
  role: string | null;
  label: string;
  width: number;
  height: number;
  fontSize: number | null;
  reason: "target" | "input-font";
}

async function auditPage(page: Page): Promise<TargetIssue[]> {
  return page.evaluate((selector) => {
    const issues: TargetIssue[] = [];
    const visible = (element: Element): boolean => {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") return false;
      if (style.pointerEvents === "none") return false;
      if (element.closest("[aria-hidden='true']")) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const isProseLink = (element: Element): boolean =>
      element.tagName === "A" &&
      element.closest(".markdown-prose, .privacy-body, .auth-footnote, .tool-step__output") !==
        null;
    for (const element of document.querySelectorAll(selector)) {
      if (!visible(element) || isProseLink(element)) continue;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const label =
        element.getAttribute("aria-label") ??
        element.textContent?.trim().replace(/\s+/g, " ").slice(0, 60) ??
        "";
      const isTextInput =
        (element instanceof HTMLInputElement &&
          !["checkbox", "radio", "file", "hidden", "range", "color"].includes(element.type)) ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement;
      const fontSize = isTextInput ? Number.parseFloat(style.fontSize) : null;
      if (rect.width < 43.5 || rect.height < 43.5) {
        issues.push({
          tag: element.tagName.toLowerCase(),
          role: element.getAttribute("role"),
          label,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
          fontSize,
          reason: "target",
        });
      }
      if (fontSize !== null && fontSize < 15.9) {
        issues.push({
          tag: element.tagName.toLowerCase(),
          role: element.getAttribute("role"),
          label,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
          fontSize,
          reason: "input-font",
        });
      }
    }
    return issues;
  }, INTERACTIVE_SELECTOR);
}

async function expectAccessiblePage(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(250);
  const issues = await auditPage(page);
  expect(issues, `${name} target and input issues`).toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    `${name} horizontal overflow`,
  ).toBe(true);
}

async function showSettingsSection(page: Page, label: string): Promise<void> {
  await page.locator(".settings-section-tabs").getByText(label, { exact: true }).click();
  await expect(
    page.locator(".settings-section__head").getByRole("heading", { name: label, exact: true }),
  ).toBeVisible();
}

test.describe("accessibility and state polish", () => {
  test.use({ serviceWorkers: "block" });

  test("keeps per-conversation drafts, clears sent drafts, and never stores incognito drafts", async ({
    page,
  }) => {
    const state = createMockApiState();
    addMockConversation(state, "Other chat", []);
    await installMockApi(page, state);

    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("first new-chat draft");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const raw = localStorage.getItem("refrisson.draft.v2.user-1.new");
          return raw ? (JSON.parse(raw) as { text?: string }).text : null;
        }),
      )
      .toBe("first new-chat draft");
    await page.reload();
    await expect(composer).toHaveValue("first new-chat draft");

    await page.getByRole("button", { name: "History" }).click();
    await page.locator(".history-open").filter({ hasText: "Other chat" }).click();
    await expect(composer).toHaveValue("");
    await composer.fill("other conversation draft");
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(composer).toHaveValue("first new-chat draft");

    await page.getByRole("button", { name: "History" }).click();
    await page.locator(".history-open").filter({ hasText: "Other chat" }).click();
    await expect(composer).toHaveValue("other conversation draft");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.locator(".assistant-answer")).toContainText("Here is a plan.", {
      timeout: 10_000,
    });
    await expect
      .poll(() =>
        page.evaluate(() =>
          localStorage.getItem("refrisson.draft.v2.user-1.conversation.conversation-1"),
        ),
      )
      .toBeNull();

    await page.getByRole("button", { name: "New chat" }).click();
    const toolsToggle = page.getByRole("button", { name: /Show chat tools|Hide chat tools/ });
    if ((await toolsToggle.getAttribute("aria-expanded")) === "false") {
      await toolsToggle.click();
    }
    await page.getByRole("button", { name: "Start incognito chat" }).click();
    const incognitoDialog = page.getByRole("alertdialog");
    await expect(incognitoDialog).toContainText("Start an incognito chat?");
    await expect(incognitoDialog).toContainText("Your typed draft is kept for later.");
    await incognitoDialog.getByRole("button", { name: "Start Incognito" }).click();
    await expect(page.getByRole("button", { name: "Turn off incognito chat" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await composer.fill("incognito secret draft");
    expect(
      await page.evaluate(() => `${JSON.stringify(localStorage)}${JSON.stringify(sessionStorage)}`),
    ).not.toContain("incognito secret draft");
    expect(
      await page.evaluate(() => {
        const raw = localStorage.getItem("refrisson.draft.v2.user-1.new");
        return raw ? (JSON.parse(raw) as { text?: string }).text : null;
      }),
    ).toBe("first new-chat draft");
  });

  test("accepts a draft offline and keeps send disabled until reconnected", async ({
    page,
    context,
  }) => {
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await expect(composer).toBeVisible();
    await context.setOffline(true);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
      window.dispatchEvent(new Event("offline"));
    });
    await expect(
      page.getByText("Offline. Drafts work; saved data needs a connection."),
    ).toBeVisible();
    await expect(composer).toBeEnabled();
    await composer.fill("offline draft");
    await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
    await expect(page.getByPlaceholder("Draft while offline")).toHaveValue("offline draft");

    await context.setOffline(false);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
      window.dispatchEvent(new Event("online"));
    });
    await expect(
      page.getByText("Offline. Drafts work; saved data needs a connection."),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send message" })).toBeEnabled();
    await page.reload();
    await expect(composer).toHaveValue("offline draft");
  });

  test("shows reconnecting and retries a dropped stream once the connection returns", async ({
    page,
    context,
  }) => {
    const state = createMockApiState({ replyText: "Reconnected answer" });
    await installMockApi(page, state);
    let dropped = false;
    await page.route("**/api/conversations/*/messages", async (route) => {
      if (!dropped && route.request().method() === "POST") {
        dropped = true;
        await context.setOffline(true);
        await route.abort("internetdisconnected");
        return;
      }
      await route.fallback();
    });

    await page.goto("/");
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Retry me");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Connection lost. Reconnecting…")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();

    await context.setOffline(false);
    await expect(page.locator(".assistant-answer")).toContainText("Reconnected answer", {
      timeout: 10_000,
    });
    await expect(page.getByText("Connection lost. Reconnecting…")).toHaveCount(0);
    await expect(page.locator(".user-bubble")).toHaveCount(1);
    await expect(page.locator(".message-row--assistant")).toHaveCount(1);
  });

  test("labels failed tools and exposes their error output", async ({ page }) => {
    const state = createMockApiState({
      toolEvents: [
        {
          toolCallId: "call-web-fail",
          toolName: "web_search",
          args: { query: "forecast" },
          output: "Search provider request failed",
          isError: true,
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/");
    const toolsToggle = page.getByRole("button", { name: /Show chat tools|Hide chat tools/ });
    if ((await toolsToggle.getAttribute("aria-expanded")) === "false") {
      await toolsToggle.click();
    }
    await page.getByRole("button", { name: "Web search", exact: true }).click();
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Weather?");
    await page.getByRole("button", { name: "Send message" }).click();

    const toolTrigger = page.getByRole("button", { name: /Web tools · 1 failed/ });
    await expect(toolTrigger).toBeVisible({ timeout: 10_000 });
    await toolTrigger.click();
    const failedOutput = page.getByRole("region", { name: "Failed tool output" });
    await expect(failedOutput).toContainText("Search provider request failed");
    await expect(page.locator(".tool-step--error .tool-step__status")).toHaveText("Failed");
  });

  test("passes touch target, input text, overflow, and keyboard checks across screens", async ({
    page,
  }) => {
    const state = createMockApiState({
      notes: [
        {
          id: "note-a11y",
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
      memories: [
        {
          id: "memory-a11y",
          scope: "private",
          text: "The garden fence paint is sage green.",
          sourceConversationId: null,
          sourceMessageId: null,
          status: "active",
          confidence: 0.9,
          reviewBy: "2027-06-17T00:00:00.000Z",
          privacy: "private",
          epistemic: null,
          filePath: "MEMORY.md",
          createdAt: "2026-12-16T10:00:00.000Z",
          updatedAt: "2026-12-16T10:00:00.000Z",
        },
      ],
    });
    addMockConversation(state, "Garden chat", []);
    await installMockApi(page, state);

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await page.keyboard.press("Tab");
    const skipLink = page.getByRole("link", { name: "Skip to content" });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeInViewport();
    await expectAccessiblePage(page, "chat empty");
    const toolsToggle = page.locator(".composer__toggle");
    await expect(toolsToggle).toHaveText("");
    await expect(page.getByRole("button", { name: "Show chat tools" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await toolsToggle.click();
    await page.getByRole("button", { name: "Web search", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Hide chat tools, Web search on" }),
    ).toBeVisible();
    await expect(page.locator(".composer__active-modes")).toContainText("Web search on");
    await expectAccessiblePage(page, "chat active modes");
    await page.getByRole("button", { name: "Web search", exact: true }).click();
    await expect(page.locator(".composer__active-modes")).toHaveCount(0);
    await toolsToggle.click();
    await expect(page.locator(".composer__extra")).toBeHidden();

    await page.getByRole("button", { name: "History" }).click();
    await expect(page.getByRole("dialog", { name: "Conversation history" })).toBeVisible();
    await expectAccessiblePage(page, "history dialog");
    await page.keyboard.press("Escape");

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    await expectAccessiblePage(page, "notes list");
    await page.getByRole("button", { name: "New note" }).click();
    await expect(page.getByRole("heading", { name: "New note" })).toBeVisible();
    await expectAccessiblePage(page, "note editor");

    await page.goto("/memory");
    await expect(page.getByRole("heading", { name: "Memory", exact: true })).toBeVisible();
    await expectAccessiblePage(page, "memory list");

    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await expectAccessiblePage(page, "settings general");
    const sliderTrackHeight = await page
      .locator(".settings-slider-row [class*='touch-pan-y']")
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(sliderTrackHeight).toBeGreaterThanOrEqual(44);
    await expect(page.locator("#settings-general")).toBeVisible();
    for (const section of ["Access", "Providers", "Data"]) {
      await showSettingsSection(page, section);
      await expectAccessiblePage(page, `settings ${section.toLowerCase()}`);
      await expect(page.locator(".settings-section:not([hidden])")).toHaveCount(1);
      await expect(page.locator("#settings-general")).toBeHidden();
    }
    await showSettingsSection(page, "Access");
    await expect(page.locator("#settings-general")).toBeHidden();
    await expect(page.locator("#profile")).toHaveCount(1);
    await expect(page.locator("#profile")).toBeHidden();
    await expectAccessiblePage(page, "settings access after hidden panels");

    await page.goto("/settings/privacy");
    await expectAccessiblePage(page, "privacy");
  });

  test("shows focus rings after keyboard navigation, not after pointer dialog closes", async ({
    page,
  }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();

    const historyButton = page.locator(".chat-toolbar").getByRole("button", { name: "History" });
    await historyButton.click();
    await expect(page.getByRole("dialog", { name: "Conversation history" })).toBeVisible();
    await page.getByRole("button", { name: "Close history" }).click();
    await expect(page.getByRole("dialog", { name: "Conversation history" })).toBeHidden();
    await expect(historyButton).toBeFocused();

    const hasVisibleShadow = (value: string) =>
      value.includes("color(") || /rgba?\((?!0,\s*0,\s*0,\s*0[,)])/.test(value);
    await expect
      .poll(async () => {
        const style = await historyButton.evaluate((element) => {
          const computed = getComputedStyle(element);
          return {
            modality: document.documentElement.dataset.inputModality,
            outlineStyle: computed.outlineStyle,
            boxShadow: computed.boxShadow,
          };
        });
        return (
          style.modality === "pointer" &&
          style.outlineStyle === "none" &&
          !hasVisibleShadow(style.boxShadow)
        );
      })
      .toBe(true);

    await page.keyboard.press("ArrowRight");
    const newChatButton = page.locator(".chat-toolbar").getByRole("button", { name: "New chat" });
    await expect(newChatButton).toBeFocused();
    await expect
      .poll(async () => {
        const style = await newChatButton.evaluate((element) => {
          const computed = getComputedStyle(element);
          return {
            modality: document.documentElement.dataset.inputModality,
            outlineStyle: computed.outlineStyle,
            outlineWidth: Number.parseFloat(computed.outlineWidth),
            boxShadow: computed.boxShadow,
          };
        });
        return (
          style.modality === "keyboard" &&
          style.outlineStyle === "solid" &&
          style.outlineWidth >= 2 &&
          hasVisibleShadow(style.boxShadow)
        );
      })
      .toBe(true);
  });

  test("preserves Enter for multiline chat drafts", async ({ page, context }) => {
    const state = createMockApiState({ replyText: "Reply arrived" });
    await installMockApi(page, state);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    const isPhone = test.info().project.name === "webkit-phone";

    await composer.fill("composing");
    const imeResult = await composer.evaluate((element) => {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      const dispatched = element.dispatchEvent(event);
      return { dispatched, defaultPrevented: event.defaultPrevented };
    });
    expect(imeResult).toEqual({ dispatched: true, defaultPrevented: false });
    await expect(page.locator(".user-bubble")).toHaveCount(0);
    await composer.fill("");

    if (isPhone) {
      await composer.focus();
      await page.keyboard.type("one");
      await page.keyboard.press("Enter");
      await page.keyboard.type("two");
      await expect(composer).toHaveValue("one\ntwo");
      await expect(page.locator(".user-bubble")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
    } else {
      await composer.focus();
      await page.keyboard.type("one");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("two");
      await expect(composer).toHaveValue("one\ntwo");
      await expect(page.locator(".user-bubble")).toHaveCount(0);
      await page.keyboard.press("Enter");
      await expect(composer).toHaveValue("");
      await expect(page.locator(".assistant-answer")).toContainText("Reply arrived", {
        timeout: 10_000,
      });
      await expect
        .poll(
          () =>
            state.messages["conversation-1"]?.find((message) => message.role === "user")?.content,
        )
        .toBe("one\ntwo");
    }

    await page.getByRole("button", { name: "New chat" }).click();
    await composer.fill("");
    await context.setOffline(true);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
      window.dispatchEvent(new Event("offline"));
    });
    await expect(page.getByText("Offline. Drafts work; saved data needs a connection.")).toBeVisible();
    await composer.fill("offline draft");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("second line");
    await expect(composer).toHaveValue("offline draft\nsecond line");
    await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
    await expect(page.locator(".user-bubble")).toHaveCount(0);

    await context.setOffline(false);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
      window.dispatchEvent(new Event("online"));
    });
    await expect(page.getByText("Offline. Drafts work; saved data needs a connection.")).toHaveCount(0);

    await composer.fill("Streaming question");
    state.gateNextSend = true;
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    await composer.fill("draft line");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("second line");
    await expect(composer).toHaveValue("draft line\nsecond line");
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    await expect
      .poll(
        () => state.messages["conversation-1"]?.filter((message) => message.role === "user").length,
      )
      .toBe(1);
    await page.getByRole("button", { name: "Stop reply" }).click();
    await expect(page.getByText("Partial answer")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
    await expect(composer).toHaveValue("draft line\nsecond line");
  });

  test("Modernization: draft ownership and send recovery", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    let blockSession = false;
    await page.route("**/api/auth/get-session", async (route) => {
      if (blockSession) {
        await route.abort("internetdisconnected");
        return;
      }
      await route.fallback();
    });
    let failCreate401 = false;
    await page.route("**/api/conversations", async (route) => {
      if (failCreate401 && route.request().method() === "POST") {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Unauthorized" }),
        });
        return;
      }
      await route.fallback();
    });
    await page.addInitScript(() => {
      if (sessionStorage.getItem("modernization-seeded")) return;
      sessionStorage.setItem("modernization-seeded", "1");
      localStorage.setItem("refrisson.draft.new", "someone else legacy");
      localStorage.setItem(
        "refrisson.lastConversation",
        JSON.stringify({ id: "conversation-1", savedAt: Date.now() }),
      );
      localStorage.setItem("refrisson.chatSearch.conversation-1", "1");
      localStorage.setItem("unrelated.key", "keep");
      localStorage.setItem(
        "refrisson.draft.v2.user-1.new",
        JSON.stringify({ text: "versioned keep", revision: "r1" }),
      );
    });

    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await expect(composer).toHaveValue("versioned keep", { timeout: 10_000 });
    const keys = await page.evaluate(() => ({
      legacyDraft: localStorage.getItem("refrisson.draft.new"),
      legacyLast: localStorage.getItem("refrisson.lastConversation"),
      legacySearch: localStorage.getItem("refrisson.chatSearch.conversation-1"),
      unrelated: localStorage.getItem("unrelated.key"),
      versioned: localStorage.getItem("refrisson.draft.v2.user-1.new"),
    }));
    expect(keys.legacyDraft).toBeNull();
    expect(keys.legacyLast).toBeNull();
    expect(keys.legacySearch).toBeNull();
    expect(keys.unrelated).toBe("keep");
    expect(keys.versioned).toContain("versioned keep");

    blockSession = true;
    await page.goto("/notes");
    await expect(page.getByText("Can't reach Refrisson")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(/\/notes$/);
    blockSession = false;
    state.signedIn = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fnotes/, { timeout: 10_000 });
    state.signedIn = true;

    await page.goto("/?new=1");
    await expect(composer).toHaveValue("versioned keep");
    await composer.fill("recover after sign in");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const raw = localStorage.getItem("refrisson.draft.v2.user-1.new");
          return raw ? (JSON.parse(raw) as { text?: string }).text : null;
        }),
      )
      .toBe("recover after sign in");
    failCreate401 = true;
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page).toHaveURL(/\/sign-in\?/, { timeout: 10_000 });
    const returnTo = new URL(page.url()).searchParams.get("returnTo");
    expect(returnTo).toBe("/?new=1");
    failCreate401 = false;
    await page.goto(returnTo ?? "/");
    await expect(composer).toHaveValue("recover after sign in");
    await expect(page.locator(".assistant-answer")).toHaveCount(0);

    state.gateNextSend = true;
    state.failStopConversation = true;
    await composer.fill("stop test question");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    await page.getByRole("button", { name: "Stop reply" }).click();
    await expect(page.getByText("Couldn't confirm the reply stopped. Try again.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    state.failStopConversation = false;
    await page.getByRole("button", { name: "Stop reply" }).click();
    await expect(page.getByText("Partial answer")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
  });

  test("Modernization: retry preserves a newer composer draft", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    let failFirstSend = true;
    await page.route("**/api/conversations/*/messages", async (route) => {
      if (failFirstSend && route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Unavailable" }),
        });
        return;
      }
      await route.fallback();
    });
    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("first version");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(composer).toHaveValue("first version");
    await composer.fill("second version");
    failFirstSend = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".assistant-answer")).toContainText("Here is a plan.", {
      timeout: 10_000,
    });
    await expect(composer).toHaveValue("second version");
    await expect
      .poll(() =>
        Object.values(state.messages)
          .flat()
          .filter((message) => message.role === "user")
          .map((message) => message.content),
      )
      .toEqual(["first version"]);
  });

  test("Modernization: leaving a live incognito chat asks first", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    const toolsToggle = page.getByRole("button", { name: /Show chat tools|Hide chat tools/ });
    if ((await toolsToggle.getAttribute("aria-expanded")) === "false") {
      await toolsToggle.click();
    }
    await page.getByRole("button", { name: "Start incognito chat" }).click();
    await composer.fill("secret question");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.locator(".assistant-answer")).toContainText("Here is a plan.", {
      timeout: 10_000,
    });

    await page.locator('a[href="/notes"]:visible').first().click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Leave this incognito chat?");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator(".assistant-answer")).toContainText("Here is a plan.");
    await expect(page).toHaveURL(/\/$/);

    await page.locator('a[href="/notes"]:visible').first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Leave and end chat" }).click();
    await expect(page).toHaveURL(/\/notes$/, { timeout: 10_000 });
    await expect
      .poll(() => state.conversations.some((conversation) => conversation.incognito))
      .toBe(false);
  });

  test("removes glass blur and highlights when solid surfaces are selected", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await page.getByRole("switch", { name: "Use solid surfaces" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-transparency", "solid");
    const styles = () =>
      page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const panel = document.querySelector(".panel");
        const panelStyle = panel ? getComputedStyle(panel) : null;
        return {
          panelBlur: root.getPropertyValue("--panel-blur").trim(),
          glassBlur: root.getPropertyValue("--glass-blur").trim(),
          ambientOpacity: root.getPropertyValue("--ambient-opacity").trim(),
          panelBackdrop: panelStyle?.backdropFilter ?? "",
        };
      });
    await expect.poll(styles).toEqual({
      panelBlur: "none",
      glassBlur: "none",
      ambientOpacity: "0",
      panelBackdrop: "none",
    });
  });
});
