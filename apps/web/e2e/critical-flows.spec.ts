import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  addMockConversation,
  completeMockPendingStream,
  createMockApiState,
  installMockApi,
  type MockMemory,
  type MockMessage,
  type MockNote,
  type MockNoteProposal,
} from "./mockApi";

declare global {
  interface Window {
    __cspViolations?: string[];
    __copied?: string;
  }
}

function notifications(page: Page) {
  return page.getByRole("region", { name: "Notifications" });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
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

function trackRequests(page: Page) {
  const counts = new Map<string, number>();
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    counts.set(pathname, (counts.get(pathname) ?? 0) + 1);
  });
  return (pathname: string) => counts.get(pathname) ?? 0;
}

async function slideToConfirm(page: Page, name: string): Promise<void> {
  const slider = page.getByRole("slider", { name });
  await expect(page.getByRole("alertdialog").getByRole("button", { name: "Cancel" })).toBeFocused();
  await slider.focus();
  await expect(slider).toBeFocused();
  await page.keyboard.down(" ");
  await page.waitForTimeout(1100);
  await page.keyboard.up(" ");
}

async function openChatTools(page: Page): Promise<void> {
  const toggle = page.getByRole("button", { name: /^(Show|Hide) chat tools/ });
  if ((await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
}

async function openHistoryActions(page: Page, title: string): Promise<void> {
  const action = page.getByRole("button", { name: `Actions for ${title}` });
  await expect(action).toBeEnabled();
  await action.focus();
  await action.press("Enter");
}

async function sendMessage(page: Page, text: string): Promise<void> {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(text);
  await page.getByRole("button", { name: "Send message" }).click();
}

// Playwright WebKit injects a transient inline style for screenshots, which our strict CSP blocks.
// Capture visual artifacts after assertions and clear that harness-only violation entry.
async function requiredBox(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Element has no bounding box");
  return box;
}

function requiredValue<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

async function captureScreen(page: Page, path: string): Promise<void> {
  await page.screenshot({ path, caret: "initial" });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          window.__cspViolations = [];
          resolve();
        });
      }),
  );
}

async function expectProseParity(root: Locator): Promise<void> {
  const metrics = await root.evaluate((element) => {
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
  expect(metrics.listItem).toEqual(metrics.paragraph);
}

async function proseContrastRatio(root: Locator): Promise<{ body: number; link: number }> {
  return root.evaluate((element) => {
    const parse = (value: string) => {
      const trimmed = value.trim();
      if (trimmed.startsWith("#") && trimmed.length === 7) {
        return {
          r: Number.parseInt(trimmed.slice(1, 3), 16),
          g: Number.parseInt(trimmed.slice(3, 5), 16),
          b: Number.parseInt(trimmed.slice(5, 7), 16),
          a: 1,
        };
      }
      const parts = trimmed.match(/[\d.]+/g)?.map(Number) ?? [];
      const scale = trimmed.startsWith("color(") ? 255 : 1;
      return {
        r: (parts[0] ?? 0) * scale,
        g: (parts[1] ?? 0) * scale,
        b: (parts[2] ?? 0) * scale,
        a: parts[3] ?? 1,
      };
    };
    const surface = parse(
      getComputedStyle(document.documentElement).getPropertyValue("--color-surface").trim() ||
        "rgb(255, 255, 255)",
    );
    const composite = (
      fg: { r: number; g: number; b: number; a: number },
      bg: { r: number; g: number; b: number },
    ) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
    });
    const backdrop = composite(parse(getComputedStyle(element).backgroundColor), surface);
    const luminance = (c: { r: number; g: number; b: number }) => {
      const channel = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
    };
    const ratio = (fgValue: string) => {
      const fg = composite(parse(fgValue), backdrop);
      const [hi, lo] = [luminance(fg), luminance(backdrop)].sort((a, b) => b - a);
      return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
    };
    const paragraph = element.querySelector("p");
    const link = element.querySelector("a");
    return {
      body: paragraph ? ratio(getComputedStyle(paragraph).color) : 0,
      link: link ? ratio(getComputedStyle(link).color) : 0,
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    window.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations?.push(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });
});

test.afterEach(async ({ page }) => {
  if (!page) return;
  const violations = await page.evaluate(() => window.__cspViolations ?? []);
  expect(violations).toEqual([]);
});

test.describe("critical flows", () => {
  test.use({ serviceWorkers: "block" });

  test("gates signed-out users and routes a fresh instance through setup to onboarding", async ({
    page,
  }) => {
    const state = createMockApiState({ signedIn: false });
    await installMockApi(page, state);

    await page.goto("/");
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("button", { name: "Use a recovery code" }).click();
    await expect(page.getByRole("button", { name: "Sign in with recovery code" })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    state.setupRequired = true;
    await page.goto("/sign-in");
    await expect(page).toHaveURL(/\/setup$/);
    await expect(page.getByRole("heading", { name: "Set up Refrisson" })).toBeVisible();
    await page.getByLabel("Your name").fill("Admin");
    await page.getByLabel("Email", { exact: true }).fill("admin@example.test");
    await page.getByRole("button", { name: "Continue to passkey" }).click();
    await expect(page).toHaveURL(/\/onboarding\?invite=setup-invite-token$/);
    await expect(page.getByRole("heading", { name: "Set up your account" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create a passkey" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("streams chat, copies code, edits, regenerates, and stops a reply", async ({ page }) => {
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
            window.__copied = text;
          },
        },
      });
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await sendMessage(page, "Plan my day");
    await expect(page.getByText("const answer = 42;")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { name: "Plan my day" })).toBeVisible();
    await page.getByRole("button", { name: "Copy code" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => window.__copied)).toContain("const answer = 42;");

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("textbox", { name: "Edit message" }).fill("Plan my week");
    await page.getByRole("button", { name: "Save and replace" }).click();
    await expect(page.getByText("Edited reply")).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Regenerate" }).click();
    await expect(page.getByText("Regenerated reply")).toBeVisible({ timeout: 10_000 });

    state.gateNextSend = true;
    await sendMessage(page, "Slow question");
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    await page.getByRole("button", { name: "Stop reply" }).click();
    await expect(page.getByText("Partial answer")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Stopped")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("runs web search and keeps cited source cards after reload", async ({ page }) => {
    const firstCitation = {
      id: "web-1",
      index: 1,
      kind: "web" as const,
      title: "Example Weather — Saturday",
      meta: "example.com",
      snippet: "Dry morning with light rain later.",
      quote: "Light rain from early afternoon.",
      url: "https://example.com/weather/saturday",
    };
    const secondCitation = {
      id: "web-2",
      index: 2,
      kind: "web" as const,
      title: "Example Weather — Sunday",
      meta: "example.com",
      snippet: "Bright and breezy all day.",
      quote: "Dry with a light breeze.",
      url: "https://example.com/weather/sunday",
    };
    const state = createMockApiState({
      replyText: "Forecast ready [1][2].",
      citations: [firstCitation, secondCitation],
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
    await openChatTools(page);
    const toggle = page.getByRole("button", { name: "Web search", exact: true });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await sendMessage(page, "Will it rain on Saturday?");
    await expect(page.locator(".assistant-answer")).toHaveAttribute("aria-busy", "false");

    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".privacy-badge")).toHaveCount(0);
    const showSources = shelf.getByRole("button", { name: "Show sources" });
    if (await showSources.isVisible()) await showSources.click();

    const firstBead = page.getByRole("button", { name: /Open source 1:/ });
    const secondBead = page.getByRole("button", { name: /Open source 2:/ });
    await expect(firstBead).toBeVisible();
    await expect(secondBead).toBeVisible();
    await expect
      .poll(async () => {
        const boxes = await page.locator(".citation-bead").evaluateAll((elements) =>
          elements.map((element) => {
            const rect = element.getBoundingClientRect();
            return { x: rect.x, width: rect.width, height: rect.height };
          }),
        );
        if (boxes.length !== 2) return false;
        const [first, second] = boxes;
        if (!first || !second) return false;
        return (
          first.width >= 44 &&
          first.height >= 44 &&
          second.width >= 44 &&
          second.height >= 44 &&
          first.x + first.width <= second.x + 0.5
        );
      })
      .toBe(true);

    await firstBead.click();
    const firstRow = shelf.locator('[data-source-id="web-1"]');
    const secondRow = shelf.locator('[data-source-id="web-2"]');
    await expect(firstRow).toHaveClass(/is-active/);
    await expect(secondRow).not.toHaveClass(/is-active/);
    const firstRowToggle = firstRow.locator(".source-row__toggle");
    await expect(firstRowToggle).toBeFocused();
    await expect(firstRowToggle).toBeInViewport();
    const firstSourceLink = firstRow.getByRole("link", { name: "Open source" });
    await expect(firstSourceLink).toHaveAttribute("href", firstCitation.url);
    await page.keyboard.press("Tab");
    await expect(firstSourceLink).toBeFocused();
    const scrollerState = await page.evaluate(() => {
      const topbar = document.querySelector(".topbar")?.getBoundingClientRect();
      return {
        appScroll: document.querySelector(".app-frame")?.scrollTop ?? -1,
        mainScroll: document.querySelector(".main")?.scrollTop ?? -1,
        topbarTop: topbar?.top ?? -1,
        topbarBottom: topbar?.bottom ?? Infinity,
        rowTop: document.querySelector(".source-row.is-active")?.getBoundingClientRect().top ?? -1,
      };
    });
    expect(scrollerState.appScroll).toBe(0);
    expect(scrollerState.mainScroll).toBe(0);
    expect(scrollerState.topbarTop).toBeGreaterThanOrEqual(0);
    expect(scrollerState.rowTop).toBeGreaterThanOrEqual(scrollerState.topbarBottom);

    await secondBead.focus();
    await page.keyboard.press("Enter");
    await expect(secondRow).toHaveClass(/is-active/);
    await expect(firstRow).not.toHaveClass(/is-active/);
    await expect(firstRow.locator(".source-detail")).toBeHidden();
    await expect(secondRow.locator(".source-detail")).toBeVisible();
    const secondRowToggle = secondRow.locator(".source-row__toggle");
    await expect(secondRowToggle).toBeFocused();
    await expect(secondRowToggle).toBeInViewport();
    const secondSourceLink = secondRow.getByRole("link", { name: "Open source" });
    await expect(secondSourceLink).toHaveAttribute("href", secondCitation.url);
    await page.keyboard.press("Tab");
    await expect(secondSourceLink).toBeFocused();
    await expect(shelf).toHaveClass(/is-tracing/);
    await expect(shelf.locator(".ribbon")).toHaveCount(1);
    expect(
      await shelf
        .locator(".ribbon-layer")
        .evaluate((element) => getComputedStyle(element).pointerEvents),
    ).toBe("none");
    expect(await shelf.evaluate((element) => getComputedStyle(element).overflow)).toBe("visible");
    expect(state.searchRequests.at(-1)).toEqual({
      path: "/api/conversations/conversation-1/messages",
      search: true,
    });

    await page.reload();
    const shelfAfterReload = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelfAfterReload).toBeVisible();
    const showSourcesAfterReload = shelfAfterReload.getByRole("button", {
      name: "Show sources",
    });
    if (await showSourcesAfterReload.isVisible()) await showSourcesAfterReload.click();
    await expect(shelfAfterReload.getByText(firstCitation.title)).toBeVisible();
    await expect(shelfAfterReload.getByText(secondCitation.title)).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("saves a chat reply to memory and manages memory history", async ({ page }) => {
    const state = createMockApiState({
      replyText: "## Paint plan\n\nUse sage green paint on the fence.",
      memoryProposal: "The garden fence is sage green.",
    });
    await installMockApi(page, state);

    await page.goto("/");
    await sendMessage(page, "What paint for the fence?");
    await expect(page.getByText(/Use sage green paint/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Remember this" }).click();
    const memoryProposal = page.getByRole("textbox", { name: "Memory proposal" });
    await expect(memoryProposal).toHaveValue("The garden fence is sage green.");
    await page.getByRole("button", { name: "Save memory" }).click();
    await expect(page.getByText("Saved to memory.")).toBeVisible();

    await page.getByRole("link", { name: "Open memory" }).click();
    await expect(page).toHaveURL(/\/memory$/);
    const memoryCard = page
      .locator(".memory-card")
      .filter({ hasText: "The garden fence is sage green." });
    await expect(memoryCard).toBeVisible();
    const actionOrder = async (card: Locator) =>
      card.evaluate((element) =>
        [...element.querySelectorAll("[aria-label]")]
          .map((item) => item.getAttribute("aria-label") ?? "")
          .filter(
            (label) =>
              label.startsWith("Memory history:") ||
              label.startsWith("Edit memory:") ||
              label.startsWith("Move memory to Deleted:") ||
              label.startsWith("Restore memory:") ||
              label.startsWith("Forget memory permanently:"),
          )
          .map((label) => label.split(":")[0]),
      );
    expect(await actionOrder(memoryCard)).toEqual([
      "Memory history",
      "Edit memory",
      "Move memory to Deleted",
      "Forget memory permanently",
    ]);
    await page.getByRole("combobox", { name: "Search memories" }).fill("garden");
    await expect(memoryCard).toBeVisible();
    await page.getByRole("combobox", { name: "Search memories" }).fill("");
    await memoryCard.getByRole("button", { name: /^Edit memory:/ }).click();
    await page.getByLabel("Edit memory text").fill("The garden fence is forest green.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(notifications(page).getByText("Memory updated.")).toBeVisible();
    const editedCard = page
      .locator(".memory-card")
      .filter({ hasText: "The garden fence is forest green." });
    await editedCard.getByRole("button", { name: /^Memory history:/ }).click();
    await page
      .locator(".memory-history")
      .getByRole("button", { name: /^Restore version from/ })
      .click();
    await expect(notifications(page).getByText("Memory restored.")).toBeVisible();
    await memoryCard.getByRole("button", { name: /^Move memory to Deleted:/ }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Move to Deleted", exact: true })
      .click();
    await expect(notifications(page).getByText("Memory moved to Deleted.")).toBeVisible();
    await page.getByRole("radio", { name: "Deleted", exact: true }).click();
    await expect(memoryCard).toBeVisible();
    expect(await actionOrder(memoryCard)).toEqual([
      "Memory history",
      "Restore memory",
      "Forget memory permanently",
    ]);
    await memoryCard.getByRole("button", { name: /^Restore memory:/ }).click();
    await expect(notifications(page).getByText("Memory restored.")).toBeVisible();
    await page.getByRole("radio", { name: "Active", exact: true }).click();
    await expect(memoryCard).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("RC3 forgets all deleted memories with confirmation", async ({ page }) => {
    const seedMemory = (
      id: string,
      text: string,
      status: MockMemory["status"],
      createdAt: string,
    ): MockMemory => ({
      id,
      scope: "private",
      text,
      sourceConversationId: null,
      sourceMessageId: null,
      status,
      confidence: 1,
      reviewBy: "2027-06-15T12:00:00.000Z",
      privacy: "private",
      epistemic: null,
      filePath: "MEMORY.md",
      createdAt,
      updatedAt: createdAt,
    });
    const state = createMockApiState({
      memories: [
        seedMemory(
          "memory-rc3-deleted-alpha",
          "Deleted alpha memory.",
          "superseded",
          "2026-12-16T10:00:00.000Z",
        ),
        seedMemory(
          "memory-rc3-deleted-bravo",
          "Deleted bravo memory.",
          "superseded",
          "2026-12-17T10:00:00.000Z",
        ),
        seedMemory(
          "memory-rc3-active",
          "Active charlie memory.",
          "active",
          "2026-12-18T10:00:00.000Z",
        ),
      ],
    });
    await installMockApi(page, state);
    const countRequest = trackRequests(page);

    await page.goto("/memory");
    await expect(page.getByRole("button", { name: "Forget all", exact: true })).toHaveCount(0);
    await page.getByRole("radio", { name: "Deleted", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Deleted memories" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Forget all", exact: true })).toBeVisible();
    await page.getByRole("radio", { name: "All", exact: true }).click();
    await expect(page.getByRole("button", { name: "Forget all", exact: true })).toHaveCount(0);
    await page.getByRole("radio", { name: "Deleted", exact: true }).click();
    await expect(page.getByRole("button", { name: "Forget all", exact: true })).toBeVisible();

    await page.getByRole("combobox", { name: "Search memories" }).fill("alpha");
    await expect(
      page.locator(".memory-card").filter({ hasText: "Deleted alpha memory." }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Forget all", exact: true })).toHaveCount(0);
    await page.getByRole("combobox", { name: "Search memories" }).fill("");
    await expect(page.getByRole("button", { name: "Forget all", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Forget all", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(
      page.locator(".memory-card").filter({ hasText: "Deleted alpha memory." }),
    ).toBeVisible();
    await expect(
      page.locator(".memory-card").filter({ hasText: "Deleted bravo memory." }),
    ).toBeVisible();
    expect(countRequest("/api/memories/forget-deleted")).toBe(0);

    state.failForgetDeletedMemories = true;
    await page.getByRole("button", { name: "Forget all", exact: true }).click();
    await slideToConfirm(page, "Slide to forget all deleted memories");
    await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText(
      "Could not forget deleted memories.",
    );
    await expect(
      page.locator(".memory-card").filter({ hasText: "Deleted alpha memory." }),
    ).toBeVisible();
    await expect(
      page.locator(".memory-card").filter({ hasText: "Deleted bravo memory." }),
    ).toBeVisible();
    expect(countRequest("/api/memories/forget-deleted")).toBe(1);
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);

    state.failForgetDeletedMemories = false;
    await page.getByRole("button", { name: "Forget all", exact: true }).click();
    await slideToConfirm(page, "Slide to forget all deleted memories");
    await expect(notifications(page).getByText("Deleted memories forgotten.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "No deleted memories" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Forget all", exact: true })).toHaveCount(0);
    expect(countRequest("/api/memories/forget-deleted")).toBe(2);

    await page.getByRole("radio", { name: "Active", exact: true }).click();
    await expect(
      page.locator(".memory-card").filter({ hasText: "Active charlie memory." }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("saves a chat reply to a note and edits, searches, and deletes it", async ({ page }) => {
    const state = createMockApiState({
      replyText: "## Paint plan\n\nUse sage green paint on the fence.",
    });
    await installMockApi(page, state);

    await page.goto("/");
    await sendMessage(page, "What paint for the fence?");
    await expect(page.getByText(/Use sage green paint/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Save to notes" }).click();
    await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Paint plan");
    await page.getByRole("textbox", { name: "Note title" }).fill("Fence paint");
    await page.getByRole("textbox", { name: "Tags" }).fill("garden");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Saved to notes.")).toBeVisible();

    await page.getByRole("link", { name: "Open notes" }).click();
    await expect(page).toHaveURL(/\/notes\?pane=note&id=[^&]+$/);
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Fence paint");
    await expect(page.locator(".note-body-disclosure")).not.toHaveAttribute("open", "");
    await expect(
      page.locator(".note-preview").getByRole("heading", { name: "Paint plan" }),
    ).toBeVisible();
    const previewBeforeBody = await page.evaluate(() => {
      const preview = document.querySelector(".note-editor-pane .note-preview");
      const body = document.querySelector("#note-body-input");
      if (!preview || !body) return false;
      return Boolean(preview.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(previewBeforeBody).toBe(true);
    await page.getByLabel("Note title", { exact: true }).fill("Garden fence paint");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(notifications(page).getByText("Note saved.")).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    const renamedCard = page.locator(".note-card").filter({ hasText: "Garden fence paint" });
    await expect(renamedCard).toBeVisible();
    await page.getByRole("combobox", { name: "Search notes" }).fill("fence");
    await expect(renamedCard).toBeVisible();
    await renamedCard.click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await slideToConfirm(page, "Slide to delete permanently");
    await expect(notifications(page).getByText("Note deleted.")).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Garden fence paint" })).toHaveCount(
      0,
    );
    await expectNoHorizontalOverflow(page);
  });

  test("returns from the Notes editor to the list before leaving Notes", async ({ page }) => {
    const longBody = `# Garden plan\n\n${"Water the herbs and paint the fence sage green.\n\n".repeat(80)}`;
    const state = createMockApiState({
      notes: [
        {
          id: "note-garden-plan",
          title: "Garden plan",
          body: longBody,
          tags: ["garden"],
          sourceUrl: null,
          sourceMessageId: null,
          epistemic: null,
          status: "active",
          reviewBy: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
        {
          id: "note-garden-supplies",
          title: "Garden supplies",
          body: "Buy seeds, twine, and sage paint.",
          tags: ["garden"],
          sourceUrl: null,
          sourceMessageId: null,
          epistemic: null,
          status: "active",
          reviewBy: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
        ...Array.from({ length: 10 }, (_, index) => {
          const minute = String(59 - index).padStart(2, "0");
          return {
            id: `note-filler-${index + 1}`,
            title: `Filler note ${index + 1}`,
            body: "Short filler body for a long list.",
            tags: [],
            sourceUrl: null,
            sourceMessageId: null,
            epistemic: null,
            status: "active" as const,
            reviewBy: null,
            createdAt: `2026-12-18T11:${minute}:00.000Z`,
            updatedAt: `2026-12-18T11:${minute}:00.000Z`,
          };
        }),
      ],
    });
    await installMockApi(page, state);
    const isPhone = (page.viewportSize()?.width ?? 1280) < 900;
    await page.setViewportSize(
      isPhone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    );
    const notesNavLink = isPhone
      ? page.locator(".bottom-dock").getByRole("link", { name: "Notes" })
      : page.locator(".side-rail").getByRole("link", { name: "Notes" });
    const gardenPlanCard = page.locator(".note-card").filter({ hasText: "Garden plan" });
    const gardenSuppliesCard = page.locator(".note-card").filter({ hasText: "Garden supplies" });
    const editorTitle = page.getByLabel("Note title", { exact: true });
    const backToNotes = page.getByRole("button", { name: "Back", exact: true });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await notesNavLink.click();
    await expect(page).toHaveURL(/\/notes$/);
    if (!isPhone) {
      const listPane = page.locator(".notes-list-pane");
      const fillerCard = page.locator(".note-card").filter({ hasText: "Filler note 6" });
      await expect(fillerCard).toHaveCount(1);
      await listPane.evaluate((element) => {
        element.scrollTop = 500;
      });
      expect(await listPane.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      await fillerCard.click();
      await expect(editorTitle).toHaveValue("Filler note 6");
      const listPaneBox = await requiredBox(listPane);
      const fillerBox = await requiredBox(fillerCard);
      expect(fillerBox.y).toBeGreaterThanOrEqual(listPaneBox.y);
      expect(fillerBox.y + fillerBox.height).toBeLessThanOrEqual(
        listPaneBox.y + listPaneBox.height,
      );
      expect(await listPane.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      expect(
        await page.locator(".page-scroll--wide").evaluate((element) => element.scrollTop),
      ).toBe(0);
      const fillerEditorPane = page.locator(".note-editor-pane");
      expect(await fillerEditorPane.evaluate((element) => element.scrollTop)).toBe(0);
      const fillerTitleBox = await requiredBox(editorTitle);
      const fillerPaneBox = await requiredBox(fillerEditorPane);
      expect(fillerTitleBox.y).toBeGreaterThanOrEqual(fillerPaneBox.y);
      expect(fillerTitleBox.y).toBeLessThan(fillerPaneBox.y + fillerPaneBox.height);
      await backToNotes.click();
      await expect(page.locator(".note-editor-pane")).toHaveCount(0);
    }
    await page.getByRole("combobox", { name: "Search notes" }).fill("garden");
    await expect(gardenPlanCard).toBeVisible();
    // The search dropdown overlays the first card; activate the card itself so
    // the click cannot land on a dropdown row (which would clear the query).
    await gardenPlanCard.evaluate((element) => {
      if (element instanceof HTMLElement) element.click();
    });
    await expect(editorTitle).toHaveValue("Garden plan");
    if (isPhone) {
      await expect(page.locator(".notes-list-pane")).toBeHidden();
    } else {
      await expect(page.locator(".notes-list-pane")).toBeVisible();
      await expect(gardenSuppliesCard).toBeVisible();
      const archivedFit = await page
        .getByRole("radio", { name: "Archived", exact: true })
        .evaluate((element) => {
          const label = element.querySelector("span") ?? element;
          return {
            elScroll: element.scrollWidth,
            elClient: element.clientWidth,
            labelScroll: label.scrollWidth,
            labelClient: label.clientWidth,
            box: element.getBoundingClientRect().width,
          };
        });
      expect(archivedFit.labelScroll).toBeLessThanOrEqual(archivedFit.labelClient + 1);
      const editorPaneState = await page.locator(".note-editor-pane").evaluate((element) => ({
        top: element.scrollTop,
        overflowY: getComputedStyle(element).overflowY,
      }));
      expect(editorPaneState.overflowY).toBe("auto");
      expect(editorPaneState.top).toBe(0);
      await expect(page.locator(".notes-list-pane")).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await expect(backToNotes).toBeVisible();
    const saveNoteButton = page.getByRole("button", { name: "Save note", exact: true });
    await expect(saveNoteButton).toBeDisabled();
    await editorTitle.fill("Garden plan!");
    await expect(saveNoteButton).toBeEnabled();
    await editorTitle.fill("Garden plan");
    await expect(saveNoteButton).toBeDisabled();

    await page.goBack();
    await expect(page).toHaveURL(/\/notes\?q=garden$/);
    await expect(page.locator(".note-editor-pane")).toHaveCount(0);
    await expect(gardenPlanCard).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Filler note 6" })).toHaveCount(0);
    await expect(gardenSuppliesCard).toBeVisible();
    await expect(gardenPlanCard).toBeFocused();

    await page.goForward();
    await expect(editorTitle).toHaveValue("Garden plan");

    if (!isPhone) {
      await page.locator(".note-editor-pane").evaluate((element) => {
        element.scrollTop = 300;
      });
      expect(
        await page.locator(".note-editor-pane").evaluate((element) => element.scrollTop),
      ).toBeGreaterThan(0);
      await gardenSuppliesCard.click();
      await expect(editorTitle).toHaveValue("Garden supplies");
      expect(await page.locator(".note-editor-pane").evaluate((element) => element.scrollTop)).toBe(
        0,
      );
      await page.goBack();
      await expect(page).toHaveURL(/\/notes\?q=garden$/);
      await expect(page.locator(".note-editor-pane")).toHaveCount(0);
      await expect(gardenPlanCard).toBeVisible();
      await page.goForward();
      await expect(editorTitle).toHaveValue("Garden supplies");
      await gardenPlanCard.click();
      await expect(editorTitle).toHaveValue("Garden plan");
    }

    const splitListWidth = isPhone
      ? 0
      : ((await page.locator(".notes-list-pane").boundingBox())?.width ?? 0);
    await (isPhone ? page.locator(".page-scroll") : page.locator(".note-editor-pane")).evaluate(
      (element) => {
        element.scrollTop = element.scrollHeight;
      },
    );
    const reviewHint = page.getByText("Optional. Leave empty to skip scheduling a review.");
    await expect(reviewHint).toBeVisible();
    const reviewHintBox = await requiredBox(reviewHint);
    if (isPhone) {
      const toolbarBox = await requiredBox(page.locator(".notes-editor-nav"));
      expect(reviewHintBox.y + reviewHintBox.height).toBeLessThanOrEqual(toolbarBox.y + 1);
    } else {
      const paneBox = await requiredBox(page.locator(".note-editor-pane"));
      expect(reviewHintBox.y).toBeGreaterThanOrEqual(paneBox.y);
      expect(reviewHintBox.y + reviewHintBox.height).toBeLessThanOrEqual(
        paneBox.y + paneBox.height,
      );
    }
    await expect(backToNotes).toBeVisible();
    const backBox = await requiredBox(backToNotes);
    expect(backBox.y).toBeGreaterThanOrEqual(0);
    expect(backBox.y).toBeLessThan(page.viewportSize()?.height ?? 844);
    expect(backBox.height).toBeGreaterThanOrEqual(44);
    if (isPhone) {
      expect(backBox.y).toBeGreaterThan((page.viewportSize()?.height ?? 844) / 2);
    }
    expect(backBox.x + backBox.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 390);
    await expectNoHorizontalOverflow(page);
    await backToNotes.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".note-editor-pane")).toHaveCount(0);
    await expect(backToNotes).toHaveCount(0);
    if (!isPhone) {
      const singleListWidth = (await page.locator(".notes-list-pane").boundingBox())?.width ?? 0;
      expect(singleListWidth).toBeGreaterThan(splitListWidth);
    }

    await gardenPlanCard.click();
    await expect(editorTitle).toHaveValue("Garden plan");
    await notesNavLink.click();
    await expect(page).toHaveURL(/\/notes\?q=garden$/);
    await expect(page.locator(".note-editor-pane")).toHaveCount(0);
    await page.goBack();
    // Pane entry was replaced on close, so Back lands on the list, not the pane.
    await expect(page).toHaveURL(/\/notes\?q=garden$/);
    await expect(page.locator(".note-editor-pane")).toHaveCount(0);
  });

  test("renders saved note citations as links without chat history", async ({ page }) => {
    const citedBody = [
      "See [\\[1\\]](<https://public.test/guide?q=a&amp;b=c>) and code `[4]`.",
      "",
      "## Sources",
      "",
      "- **[1]** [Guide](<https://public.test/guide?q=a&amp;b=c>)",
      "",
    ].join("\n");
    const state = createMockApiState({
      notes: [
        {
          id: "note-cited",
          title: "Cited guide",
          body: citedBody,
          tags: [],
          sourceUrl: null,
          sourceMessageId: null,
          epistemic: null,
          status: "active",
          reviewBy: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    const noteCard = page.locator(".note-card").filter({ hasText: "Cited guide" });
    await expect(noteCard).toBeVisible();
    await noteCard.click();

    const preview = page.locator(".note-preview");
    await expect(preview.getByRole("heading", { name: "Sources" })).toBeVisible();
    const inlineLink = preview.getByRole("link", { name: "[1]" }).first();
    await expect(inlineLink).toBeVisible();
    await expect(inlineLink).toHaveAttribute("href", "https://public.test/guide?q=a&b=c");
    await expect(inlineLink).toHaveAttribute("target", "_blank");
    await expect(inlineLink).toHaveAttribute("rel", /noopener/);
    const sourceLink = preview.getByRole("link", { name: "Guide" });
    await expect(sourceLink).toBeVisible();
    await expect(sourceLink).toHaveAttribute("href", "https://public.test/guide?q=a&b=c");
    await expect(sourceLink).toHaveAttribute("target", "_blank");
    await expect(sourceLink).toHaveAttribute("rel", /noopener/);
    await expect(preview.locator("code", { hasText: "[4]" })).toBeVisible();
    await expect(preview.locator("a", { hasText: "[4]" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("reviews and moves a captured page in chat without leaving for Notes", async ({ page }) => {
    const state = createMockApiState({
      replyText: "Page captured. Review it below, or open the Notes Inbox.",
      noteInbox: [
        {
          id: "inbox-capture-1",
          title: "Captured guide",
          body: "## Captured heading\n\nUse sage green paint for fences.\n\n- Fence bullet one\n- Fence bullet two",
          tags: [],
          sourceUrl: "https://public.test/guide",
          epistemic: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
      ],
      toolEvents: [
        {
          toolCallId: "call-capture-1",
          toolName: "note_capture_url",
          args: { url: "https://public.test/guide" },
          output: "Page captured. Review it below, or open the Notes Inbox.",
          details: { inboxItemId: "inbox-capture-1" },
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/");
    await openChatTools(page);
    await page.getByRole("button", { name: "Web search", exact: true }).click();
    await sendMessage(page, "Capture https://public.test/guide for review");
    await expect(
      page.getByText("Page captured. Review it below, or open the Notes Inbox."),
    ).toBeVisible({
      timeout: 10_000,
    });

    const card = page.locator(".capture-review");
    await expect(card.getByText("Review this capture")).toBeVisible();
    await expect(card.getByRole("heading", { name: "Captured heading" })).toBeVisible();
    await expectProseParity(card.locator(".note-preview"));
    await card.getByLabel("Capture title").fill("Moved guide");
    await card.getByRole("button", { name: "Move to note" }).click();
    await expect(page.getByText("Capture moved to notes.")).toBeVisible();

    await page.getByRole("link", { name: "Open note" }).click();
    await expect(page).toHaveURL(/\/notes\?pane=note&id=/);
    await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("Moved guide");
    await expectNoHorizontalOverflow(page);
  });

  test("Modernization: capture and review destinations", async ({ page }) => {
    const state = createMockApiState({
      replyText: "Page captured for review.",
      noteInbox: [
        {
          id: "inbox-capture-1",
          title: "Captured guide",
          body: "## Captured heading\n\nUse sage green paint for fences.",
          tags: [],
          sourceUrl: "https://public.test/guide",
          epistemic: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
      ],
      pendingProposals: [
        {
          id: "proposal-memory-1",
          action: "create",
          text: "The fence paint is sage green.",
          reason: "User confirmed the colour",
          status: "pending",
          createdAt: "2026-12-16T09:00:00.000Z",
        },
        {
          id: "proposal-memory-2",
          action: "create",
          text: "The gate needs oil.",
          reason: "User mentioned the gate",
          status: "pending",
          createdAt: "2026-12-16T09:01:00.000Z",
        },
      ],
      toolEvents: [
        {
          toolCallId: "call-capture-1",
          toolName: "note_capture_url",
          args: { url: "https://public.test/guide" },
          output: "Page captured for review.",
          details: { inboxItemId: "inbox-capture-1" },
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/notes?view=inbox");
    await expect(page.getByRole("heading", { name: "Captures to review" })).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Captured guide" })).toBeVisible();

    let failCaptureLoad = true;
    await page.route("**/api/note-inbox/inbox-capture-1", async (route) => {
      if (failCaptureLoad && route.request().method() === "GET") {
        await route.abort("internetdisconnected");
        return;
      }
      await route.fallback();
    });
    await page.goto("/");
    await openChatTools(page);
    await page.getByRole("button", { name: "Web search", exact: true }).click();
    await sendMessage(page, "Capture https://public.test/guide for review");
    const card = page.locator(".capture-review");
    await expect(card.getByText("Review this capture")).toBeVisible({ timeout: 10_000 });
    await expect(card.getByRole("button", { name: "Try again" })).toBeVisible();
    failCaptureLoad = false;
    await card.getByRole("button", { name: "Try again" }).click();
    await expect(card.getByLabel("Capture title")).toHaveValue("Captured guide");

    const openInNotes = card.getByRole("link", { name: "Open in Notes" });
    await expect(openInNotes).toHaveAttribute("href", /pane=inbox&id=inbox-capture-1/);
    const notesTab = await page.context().newPage();
    await installMockApi(notesTab, state);
    const href = await openInNotes.evaluate((el) => el.getAttribute("href") ?? "");
    await notesTab.goto(new URL(href, page.url()).toString());
    await expect(notesTab.getByRole("heading", { name: "Review capture" })).toBeVisible();
    await expect(notesTab.getByLabel("Note title", { exact: true })).toHaveValue("Captured guide");
    await notesTab.close();

    await page.goto("/review");
    await expect(page.getByRole("heading", { name: "Assistant proposals" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Captures" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Record maintenance" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Captures to review" })).toBeVisible();
    await expect(page.getByText("1 waiting").first()).toBeVisible();

    await page.getByRole("link", { name: "Memory proposals" }).click();
    await expect(page).toHaveURL(/\/proposals\?kind=memory/);
    await expect(page.getByRole("link", { name: "Back to Review" })).toBeVisible();
    await page.getByRole("checkbox", { name: /The fence paint is sage green/ }).check();
    await page.getByRole("checkbox", { name: /The gate needs oil/ }).check();
    await expect(page.getByText("2 of 2 selected")).toBeVisible();
    await page
      .getByRole("button", { name: /Dismiss this memory proposal/ })
      .first()
      .click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Dismiss this proposal?");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("2 of 2 selected")).toBeVisible();
  });

  test("Modernization: provider recovery returns to chat", async ({ page }) => {
    const state = createMockApiState({ requireCredential: true });
    state.settings.defaultProvider = "opencode";
    state.settings.defaultModel = "claude-haiku-4-5";
    await installMockApi(page, state);

    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("keep this draft");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("link", { name: "Configure provider" })).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole("link", { name: "Configure provider" }).click();
    await expect(page).toHaveURL(/\/settings#provider-credentials$/);
    await expect(page.getByText("Finish setting up your provider")).toBeVisible();
    await expect(page.getByText("1. Add a provider credential")).toBeVisible();
    await expect(page.getByText("2. Choose a default model")).toBeVisible();
    await expect(page.getByRole("link", { name: "Return to chat" })).toHaveCount(0);

    const credentialsPanel = page.locator("#provider-credentials");
    await credentialsPanel.getByLabel("Provider", { exact: true }).fill("opencode-go");
    await credentialsPanel.getByLabel("API key", { exact: true }).fill("sk-test-secret-1234");
    await credentialsPanel.getByRole("button", { name: "Save credential" }).click();
    await expect(
      credentialsPanel.locator(".settings-item").filter({ hasText: "opencode-go" }),
    ).toBeVisible();
    await expect(page.getByText("1. Add a provider credential — Done")).toBeVisible({
      timeout: 10_000,
    });
    expect(state.settings.defaultProvider).toBe("opencode");
    await expect(page.getByRole("link", { name: "Return to chat" })).toHaveCount(0);

    const modelPanel = page.locator('section[aria-labelledby="default-model-title"]');
    await chooseOption(page, "Default provider", "OpenCode Go (opencode-go)");
    await modelPanel.getByRole("button", { name: "Save default model" }).click();
    await expect(modelPanel.getByText("Default model saved.")).toBeVisible();
    await page.getByRole("link", { name: "Return to chat" }).click();
    await expect(page).toHaveURL(/conversation=conversation-1/, { timeout: 10_000 });
    await expect(composer).toHaveValue("keep this draft");

    await page.goto("/settings");
    await showSettingsSection(page, "Providers");
    await expect(page.getByText("Finish setting up your provider")).toHaveCount(0);
  });

  test("shows the rendered capture preview alongside the body in review", async ({ page }) => {
    const state = createMockApiState({
      noteInbox: [
        {
          id: "inbox-preview-1",
          title: "Preview guide",
          body: "## Preview heading\n\nUse sage green **paint**.\n\n- Preview bullet one\n- Preview bullet two",
          tags: [],
          sourceUrl: "https://public.test/guide",
          epistemic: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Captures to review" })).toBeVisible();
    await page.locator(".note-inbox .note-card").filter({ hasText: "Preview guide" }).click();
    await expect(page.getByRole("heading", { name: "Review capture" })).toBeVisible();
    const preview = page.locator(".note-editor-pane .note-preview");
    await expect(preview.getByRole("heading", { name: "Preview heading" })).toBeVisible();
    await expectProseParity(preview);
    await expect(page.locator("#note-inbox-body-input")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("renders readable Markdown in the Notes reader and Inbox", async ({ page }, testInfo) => {
    const token = "x".repeat(120);
    const longCodeLine = `const padding = "${"a".repeat(220)}";`;
    const columns = Array.from({ length: 10 }, (_, index) => `Col${index + 1}`);
    const fixture = [
      `Intro paragraph with **bold words**, *emphasis*, ~~deleted words~~, and \`inline code\` plus ${token}. Save at https://example.test/autolink and see the [saved source](https://example.test/source). First claim[^note] and second claim[^note].`,
      "",
      "## Confirmed or revealed",
      "",
      "- Tight one",
      "- Tight two",
      "  - Nested tight",
      "",
      "# Level one",
      "",
      "## Level two",
      "",
      "### Level three",
      "",
      "#### Level four",
      "",
      "##### Level five",
      "",
      "###### Level six",
      "",
      "- Loose item first paragraph",
      "",
      "  Continuation paragraph here.",
      "",
      "- Second loose item",
      "",
      "3. Third ordered",
      "4. Fourth ordered",
      "",
      "- [ ] unchecked task",
      "- [x] checked task",
      "- Regular mixed bullet",
      "",
      "> Quote first paragraph.",
      ">",
      "> Quote second paragraph.",
      "",
      "---",
      "",
      "```js",
      longCodeLine,
      "```",
      "",
      "```unknownlang",
      "plain fence <>& text",
      "```",
      "",
      `| ${columns.join(" | ")} |`,
      `| ${[...columns.slice(0, 9).map(() => "---"), "---:"].join(" | ")} |`,
      `| ${columns.slice(0, 9).join(" | ")} | ${"y".repeat(60)} |`,
      "",
      "![Oversized chart](__ORIGIN__/oversized.svg)",
      "",
      "![Remote chart](https://example.test/remote.png)",
      "",
      "![Broken chart](__ORIGIN__/missing.svg)",
      "",
      "![Rejected chart](javascript:alert(1))",
      "",
      "[^note]: Footnote explanation.",
    ].join("\n");
    const noteSeed = {
      id: "note-prose-fixture",
      title: "Prose fixture",
      body: fixture,
      tags: [],
      sourceUrl: null,
      sourceMessageId: null,
      epistemic: null,
      status: "active" as const,
      reviewBy: null,
      createdAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
    };
    const state = createMockApiState({
      notes: [noteSeed],
      noteInbox: [
        {
          id: "inbox-prose-fixture",
          title: "Prose fixture capture",
          body: fixture,
          tags: [],
          sourceUrl: "https://public.test/capture",
          epistemic: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
      ],
    });
    let remoteImageRequests = 0;
    page.on("request", (request) => {
      if (request.url().includes("example.test/remote.png")) remoteImageRequests += 1;
    });
    await page.route("**/oversized.svg", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400"><rect width="1200" height="400" fill="#175844"/></svg>`,
      }),
    );
    await page.route("**/missing.svg", (route) =>
      route.fulfill({ status: 404, contentType: "text/plain", body: "missing" }),
    );
    await page.addInitScript(() => {
      if (!window.localStorage.getItem("refrisson.theme")) {
        window.localStorage.setItem("refrisson.theme", "light");
      }
    });
    await installMockApi(page, state);
    await page.setViewportSize(
      testInfo.project.name === "webkit-phone"
        ? { width: 390, height: 844 }
        : { width: 1280, height: 800 },
    );
    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    const origin = await page.evaluate(() => location.origin);
    const seededNote = state.notes[0];
    if (seededNote) seededNote.body = fixture.replaceAll("__ORIGIN__", origin);
    const seededCapture = state.noteInbox[0];
    if (seededCapture) seededCapture.body = fixture.replaceAll("__ORIGIN__", origin);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();

    const openSavedNote = async () => {
      await page.goto("/notes");
      const opened = page.locator(".note-preview.markdown-prose").first();
      const heading = opened.getByRole("heading", { name: "Confirmed or revealed" });
      try {
        await expect(heading).toBeVisible({ timeout: 3_000 });
      } catch {
        await page.locator(".note-card").filter({ hasText: "Prose fixture" }).first().click();
        await expect(heading).toBeVisible();
      }
      return opened;
    };

    const preview = await openSavedNote();
    const chartImage = preview.locator('img[alt="Oversized chart"]');
    await chartImage.scrollIntoViewIfNeeded();
    await expect
      .poll(() => chartImage.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    const metrics = await preview.evaluate((root) => {
      const read = (node: Element | null) => {
        if (!node) throw new Error("missing prose node");
        const style = getComputedStyle(node);
        return {
          color: style.color,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight,
          opacity: style.opacity,
          fontStyle: style.fontStyle,
        };
      };
      const rect = (node: Element | null) => node?.getBoundingClientRect() ?? null;
      const intro = root.querySelector("p");
      const tightLi =
        [...root.querySelectorAll("li")].find(
          (node) =>
            node.querySelector("p") === null &&
            (node.textContent ?? "").trim().startsWith("Tight one"),
        ) ?? null;
      const looseP =
        [...root.querySelectorAll("li > p")].find((node) =>
          (node.textContent ?? "").includes("Continuation"),
        ) ?? null;
      const quoteP = root.querySelector("blockquote p");
      const confirmed =
        [...root.querySelectorAll("h2")].find((node) => node.textContent?.includes("Confirmed")) ??
        null;
      const strong = intro?.querySelector("strong") ?? null;
      const emphasis = intro?.querySelector("em") ?? null;
      const deleted = intro?.querySelector("del") ?? null;
      const autoLink =
        [...root.querySelectorAll("a")].find(
          (node) => node.getAttribute("href") === "https://example.test/autolink",
        ) ?? null;
      const headings = [...root.querySelectorAll("h1, h2, h3, h4, h5, h6")]
        .filter((node) => (node.textContent ?? "").includes("Level"))
        .map((node) => ({
          tag: node.tagName,
          size: Number.parseFloat(getComputedStyle(node).fontSize),
        }));
      const checkboxes = [...root.querySelectorAll('input[type="checkbox"]')].map((node) => ({
        checked: (node as HTMLInputElement).checked,
        disabled: (node as HTMLInputElement).disabled,
      }));
      const regularLi =
        [...root.querySelectorAll("li")].find((node) =>
          (node.textContent ?? "").trim().startsWith("Regular mixed"),
        ) ?? null;
      const taskLi =
        [...root.querySelectorAll("li")].find((node) =>
          (node.textContent ?? "").trim().startsWith("checked task"),
        ) ?? null;
      const orderedList =
        [...root.querySelectorAll("ol")].find((node) =>
          (node.querySelector("li")?.textContent ?? "").trim().startsWith("Third"),
        ) ?? null;
      const cells = [...root.querySelectorAll("table th")];
      const dataCells = [...root.querySelectorAll("table td")];
      const numericCell = dataCells[dataCells.length - 1] ?? null;
      const jsPre =
        [...root.querySelectorAll("pre")].find((node) =>
          (node.textContent ?? "").includes("const padding"),
        ) ?? null;
      const tableScroll = root.querySelector(".table-scroll");
      const image = root.querySelector('img[alt="Oversized chart"]') as HTMLImageElement | null;
      const refAnchors = [...root.querySelectorAll("a[data-footnote-ref]")];
      const firstRef = refAnchors[0] ?? null;
      const describedBy = firstRef?.getAttribute("aria-describedby") ?? null;
      const introRect = rect(intro);
      const confirmedRect = rect(confirmed);
      const listRect = rect(confirmed?.nextElementSibling ?? null);
      return {
        intro: read(intro),
        tight: read(tightLi),
        loose: read(looseP),
        quote: read(quoteP),
        strongWeight: strong ? getComputedStyle(strong).fontWeight : null,
        emphasisStyle: emphasis ? getComputedStyle(emphasis).fontStyle : null,
        deletedDecoration: deleted ? getComputedStyle(deleted).textDecorationLine : null,
        linkUnderline: autoLink ? getComputedStyle(autoLink).textDecorationLine : null,
        headings,
        h2Gap: introRect && confirmedRect ? confirmedRect.top - introRect.bottom : null,
        headingToList: confirmedRect && listRect ? listRect.top - confirmedRect.bottom : null,
        checkboxes,
        regularListStyle: regularLi ? getComputedStyle(regularLi).listStyleType : null,
        taskListStyle: taskLi ? getComputedStyle(taskLi).listStyleType : null,
        orderedStart: orderedList?.getAttribute("start") ?? null,
        headerCount: cells.length,
        headerTags: [...new Set(cells.map((node) => node.tagName))],
        numericAlign: numericCell ? getComputedStyle(numericCell).textAlign : null,
        codeOverflow: jsPre ? jsPre.scrollWidth - jsPre.clientWidth : null,
        tableOverflow: tableScroll ? tableScroll.scrollWidth - tableScroll.clientWidth : null,
        image: {
          naturalWidth: image?.naturalWidth ?? 0,
          width: image?.clientWidth ?? 0,
          alt: image?.alt ?? null,
          previewWidth: root.clientWidth,
        },
        footnote: {
          refs: refAnchors.length,
          backs: root.querySelectorAll("a[data-footnote-backref]").length,
          describedTargetExists: describedBy
            ? root.querySelector(`#${CSS.escape(describedBy)}`) !== null
            : false,
        },
      };
    });
    expect(metrics.tight).toEqual(metrics.intro);
    expect(metrics.loose).toEqual(metrics.intro);
    expect(metrics.quote).toEqual(metrics.intro);
    expect(Number.parseFloat(metrics.intro.fontSize)).toBeCloseTo(16, 0);
    expect(metrics.strongWeight).toBe("650");
    expect(metrics.emphasisStyle).toBe("italic");
    expect(metrics.deletedDecoration).toContain("line-through");
    expect(metrics.linkUnderline).toContain("underline");
    for (let index = 1; index < metrics.headings.length; index += 1) {
      const previous = metrics.headings[index - 1];
      const current = metrics.headings[index];
      if (previous && current) expect(current.size).toBeLessThan(previous.size);
    }
    expect(metrics.h2Gap).not.toBeNull();
    expect(metrics.h2Gap ?? 0).toBeGreaterThanOrEqual(20);
    expect(metrics.headingToList).not.toBeNull();
    expect(metrics.headingToList ?? 0).toBeLessThan(metrics.h2Gap ?? 0);
    expect(metrics.checkboxes).toEqual([
      { checked: false, disabled: true },
      { checked: true, disabled: true },
    ]);
    expect(metrics.regularListStyle).not.toBe("none");
    expect(metrics.taskListStyle).toBe("none");
    expect(metrics.orderedStart).toBe("3");
    expect(metrics.headerCount).toBe(10);
    expect(metrics.headerTags).toEqual(["TH"]);
    expect(metrics.numericAlign).toBe("right");
    expect(metrics.codeOverflow ?? 0).toBeGreaterThan(0);
    expect(metrics.tableOverflow ?? 0).toBeGreaterThan(0);
    expect(metrics.image.naturalWidth).toBeGreaterThan(0);
    expect(metrics.image.width).toBeLessThanOrEqual(metrics.image.previewWidth + 1);
    expect(metrics.image.alt).toBe("Oversized chart");
    expect(metrics.footnote.refs).toBe(2);
    expect(metrics.footnote.backs).toBe(2);
    expect(metrics.footnote.describedTargetExists).toBe(true);
    await expect(preview.getByText("Remote chart")).toBeVisible();
    await expect(preview.getByText("Broken chart")).toBeVisible();
    await expect(preview.getByText("Rejected chart")).toBeVisible();
    expect(remoteImageRequests).toBe(0);
    const lightContrast = await proseContrastRatio(preview);
    expect(lightContrast.body).toBeGreaterThanOrEqual(4.5);
    expect(lightContrast.link).toBeGreaterThanOrEqual(4.5);
    await preview.getByRole("heading", { name: "Confirmed or revealed" }).scrollIntoViewIfNeeded();
    await captureScreen(page, testInfo.outputPath("markdown-note-light.png"));
    const codeRegion = preview.locator("pre").filter({ hasText: "const padding" }).first();
    await codeRegion.scrollIntoViewIfNeeded();
    await codeRegion.focus();
    await expect
      .poll(async () => {
        await page.keyboard.press("ArrowRight");
        return codeRegion.evaluate((element) => element.scrollLeft);
      })
      .toBeGreaterThan(0);
    const fencedCodeStyle = await codeRegion.locator("code").evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        padding: style.padding,
        borderTopWidth: style.borderTopWidth,
        fontSize: style.fontSize,
        preFontSize: getComputedStyle(element.closest("pre") as HTMLElement).fontSize,
      };
    });
    expect(fencedCodeStyle.padding).toBe("0px");
    expect(fencedCodeStyle.borderTopWidth).toBe("0px");
    expect(fencedCodeStyle.fontSize).toBe(fencedCodeStyle.preFontSize);
    const tableRegion = preview.locator(".table-scroll").first();
    await tableRegion.scrollIntoViewIfNeeded();
    await tableRegion.focus();
    await expect
      .poll(async () => {
        await page.keyboard.press("ArrowRight");
        return tableRegion.evaluate((element) => element.scrollLeft);
      })
      .toBeGreaterThan(0);
    const footnoteRefs = preview.locator("a[data-footnote-ref]");
    await footnoteRefs.first().focus();
    await page.keyboard.press("Enter");
    const afterRef = await preview.evaluate((root) => {
      const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      return {
        inside: target ? root.contains(target) : false,
        isItem: target?.tagName === "LI",
        text: target?.textContent ?? "",
      };
    });
    expect(afterRef.inside).toBe(true);
    expect(afterRef.isItem).toBe(true);
    expect(afterRef.text).toContain("Footnote explanation.");
    const footnoteBacks = preview.locator("a[data-footnote-backref]");
    await footnoteBacks.nth(1).focus();
    await page.keyboard.press("Enter");
    const afterBack = await preview.evaluate((root) => {
      const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      return {
        inside: target ? root.contains(target) : false,
        isRef: target?.tagName === "A",
        id: target?.id ?? "",
        text: target?.textContent ?? "",
      };
    });
    expect(afterBack.inside).toBe(true);
    expect(afterBack.isRef).toBe(true);
    expect(afterBack.id).toContain("fnref-note-2");
    expect(afterBack.text).toContain("1");
    await expectNoHorizontalOverflow(page);

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Captures to review" })).toBeVisible();
    await page
      .locator(".note-inbox .note-card")
      .filter({ hasText: "Prose fixture capture" })
      .click();
    const inboxPreview = page.locator(".note-editor-pane .note-preview");
    await expect(
      inboxPreview.getByRole("heading", { name: "Confirmed or revealed" }),
    ).toBeVisible();
    await expectProseParity(inboxPreview);
    await captureScreen(page, testInfo.outputPath("markdown-inbox-light.png"));
    await expectNoHorizontalOverflow(page);

    await page.evaluate(() => window.localStorage.setItem("refrisson.theme", "dark"));
    await page.reload();
    const darkPreview = await openSavedNote();
    const darkIntroColor = await darkPreview
      .locator("p")
      .first()
      .evaluate((element) => getComputedStyle(element).color);
    expect(darkIntroColor).not.toBe(metrics.intro.color);
    const darkContrast = await proseContrastRatio(darkPreview);
    expect(darkContrast.body).toBeGreaterThanOrEqual(4.5);
    expect(darkContrast.link).toBeGreaterThanOrEqual(4.5);
    await captureScreen(page, testInfo.outputPath("markdown-note-dark.png"));

    await page.evaluate(() => window.localStorage.setItem("refrisson.transparency", "solid"));
    await page.reload();
    const solidPreview = await openSavedNote();
    expect(await page.evaluate(() => document.documentElement.dataset.transparency)).toBe("solid");
    const solidBackground = await solidPreview.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(solidBackground).not.toBe("transparent");
    expect(solidBackground).not.toBe("rgba(0, 0, 0, 0)");
    await captureScreen(page, testInfo.outputPath("markdown-note-dark-solid.png"));

    await page.evaluate(() => window.localStorage.setItem("refrisson.textScale", "120"));
    await page.reload();
    const scaledPreview = await openSavedNote();
    const scaledSize = Number.parseFloat(
      await scaledPreview
        .locator("p")
        .first()
        .evaluate((element) => getComputedStyle(element).fontSize),
    );
    expect(Math.abs(scaledSize - 19.2)).toBeLessThanOrEqual(1);
    await expectNoHorizontalOverflow(page);
    await captureScreen(page, testInfo.outputPath("markdown-note-scaled.png"));
  });

  test("renders flattened navbox note tables without stray pipes", async ({ page }, testInfo) => {
    const body = [
      "|",
      "[v](https://example.test/v) [t](https://example.test/t) [e](https://example.test/e)",
      "",
      "[Tutorials](https://example.test/tutorials) |  |",
      "| --- | --- |",
      "|",
      "",
      "|  Introductory |  |",
      "| --- | --- |",
      "| Basics |",
      "Menu screen",
      "",
      " |",
      "| Beginner guides |",
      "",
      " [Beginner's guide](https://example.test/beginner) [Your first 10 minutes](https://example.test/first)",
      " |",
      "| Newcomer survival |",
      "",
      " [Best biomes](https://example.test/biomes)",
    ].join("\n");
    const state = createMockApiState({
      notes: [
        {
          id: "note-navbox-fixture",
          title: "Navbox fixture",
          body,
          tags: [],
          sourceUrl: null,
          sourceMessageId: null,
          epistemic: null,
          status: "active" as const,
          reviewBy: null,
          createdAt: "2026-12-18T12:00:00.000Z",
          updatedAt: "2026-12-18T12:00:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);
    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    await page.locator(".note-card").filter({ hasText: "Navbox fixture" }).first().click();
    const preview = page.locator(".note-preview.markdown-prose").first();
    await expect(preview.getByText("Beginner guides", { exact: true })).toBeVisible();
    await expect(preview.getByText("Introductory")).toBeVisible();
    const strayPipes = await preview.evaluate(
      (root) =>
        [...root.querySelectorAll("p")].filter((node) =>
          (node.textContent ?? "").trim().startsWith("|"),
        ).length,
    );
    expect(strayPipes).toBe(0);
    await expect(preview.locator("table")).toHaveCount(1);
    await expect(preview.getByRole("link", { name: "Tutorials" })).toBeVisible();
    const introCells = await preview.locator("table th, table td").count();
    expect(introCells).toBe(3);
    await expectNoHorizontalOverflow(page);
    await captureScreen(page, testInfo.outputPath("markdown-navbox.png"));
  });

  test("renders sent Markdown prompts without changing their source", async ({
    page,
  }, testInfo) => {
    const promptText = [
      "## Prompt heading",
      "",
      "Bold **sentence** here",
      "Second line",
      "",
      "- Outer item",
      "  - Nested item",
      "",
      "[safe link](https://example.test/prompt)",
      "",
      "Literal <example>markup</example> here",
      "",
      "```js",
      "const promptAnswer = 42;",
      "```",
      "",
      "Prompt claim[^note]",
      "",
      "[^note]: Prompt footnote.",
    ].join("\n");
    const state = createMockApiState({
      replyText: "Short reply with a footnote.[^note]\n\n[^note]: Assistant footnote.",
    });
    await installMockApi(page, state);
    await page.goto("/");
    await sendMessage(page, promptText);
    await expect(page.getByText("Short reply with a footnote.")).toBeVisible({ timeout: 10_000 });
    await expect(
      page.locator(".assistant-answer--chat").getByText("Assistant footnote."),
    ).toBeVisible();

    const bubble = page.locator(".user-bubble.markdown-prose--prompt");
    await expect(bubble.getByRole("heading", { name: "Prompt heading" })).toBeVisible();
    await expect(bubble.locator("strong", { hasText: "sentence" })).toBeVisible();
    const strongWeight = await bubble
      .locator("strong")
      .first()
      .evaluate((element) => getComputedStyle(element).fontWeight);
    expect(strongWeight).toBe("650");
    await expect(bubble.locator("li", { hasText: "Outer item" }).first()).toBeVisible();
    await expect(bubble.locator("li li", { hasText: "Nested item" })).toBeVisible();
    await expect(bubble.locator("pre", { hasText: "const promptAnswer" })).toBeVisible();
    await expect(bubble).toContainText("<example>markup</example>");
    await expect(bubble.locator("example")).toHaveCount(0);
    await expect(bubble.locator("br")).toHaveCount(1);
    const linePositions = await bubble.evaluate((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const locate = (needle: string) => {
        let node = walker.nextNode();
        while (node) {
          if (node.textContent?.includes(needle)) {
            const range = document.createRange();
            range.selectNodeContents(node);
            return range.getBoundingClientRect().top;
          }
          node = walker.nextNode();
        }
        return null;
      };
      return { first: locate("Bold"), second: locate("Second line") };
    });
    expect(linePositions.first).not.toBeNull();
    expect(linePositions.second ?? 0).toBeGreaterThan(linePositions.first ?? 0);
    const promptLink = bubble.getByRole("link", { name: "safe link" });
    await expect(promptLink).toHaveAttribute("href", "https://example.test/prompt");
    await expect(promptLink).toHaveAttribute("target", "_blank");
    await expect(promptLink).toHaveAttribute("rel", /noopener/);
    const linkDecoration = await promptLink.evaluate(
      (element) => getComputedStyle(element).textDecorationLine,
    );
    expect(linkDecoration).toContain("underline");
    await promptLink.focus();
    await expect(promptLink).toBeFocused();
    const promptPre = bubble.locator("pre").first();
    await page.keyboard.press("Tab");
    await expect(promptPre).toBeFocused();
    const preOutline = await promptPre.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        outlineStyle: style.outlineStyle,
        outlineColor: style.outlineColor,
        color: style.color,
      };
    });
    expect(preOutline.outlineStyle).toBe("solid");
    expect(preOutline.outlineColor).toBe(preOutline.color);
    const footnoteIds = await page.evaluate(() => {
      const collect = (selector: string) =>
        [...document.querySelectorAll(`${selector} [id]`)].map((node) => node.id);
      const promptIds = collect(".user-bubble").filter((id) => /fn(ref)?-|footnote-label/.test(id));
      const answerIds = collect(".assistant-answer--chat").filter((id) =>
        /fn(ref)?-|footnote-label/.test(id),
      );
      return { promptIds, answerIds, overlap: promptIds.filter((id) => answerIds.includes(id)) };
    });
    expect(footnoteIds.promptIds.length).toBeGreaterThan(0);
    expect(footnoteIds.answerIds.length).toBeGreaterThan(0);
    expect(footnoteIds.overlap).toEqual([]);
    expect(new Set(footnoteIds.promptIds).size).toBe(footnoteIds.promptIds.length);
    expect(new Set(footnoteIds.answerIds).size).toBe(footnoteIds.answerIds.length);
    await expectNoHorizontalOverflow(page);
    await captureScreen(page, testInfo.outputPath("markdown-prompt.png"));

    await page.locator(".message-footer--user").getByRole("button", { name: "Edit" }).click();
    await expect(page.locator(".edit-message__input")).toHaveValue(promptText);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(bubble.getByRole("heading", { name: "Prompt heading" })).toBeVisible();
  });

  test("keeps the web search toggle state per chat across navigation", async ({ page }) => {
    const state = createMockApiState({ replyText: "Fine." });
    await installMockApi(page, state);

    await page.goto("/");
    await openChatTools(page);
    const toggle = page.getByRole("button", { name: "Web search", exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await sendMessage(page, "First chat message");
    await expect(page.getByText("Fine.")).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/[?&]conversation=/);

    await page.goto("/notes");
    await page.goBack();
    await openChatTools(page);
    await expect(page.getByRole("button", { name: "Web search", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("runs incognito without saving history or memory traces", async ({ page }) => {
    const state = createMockApiState({ replyText: "Replied without saved sources." });
    await installMockApi(page, state);

    await page.goto("/");
    await openChatTools(page);
    await page.getByRole("button", { name: "Start incognito chat" }).click();
    await expect(page.getByRole("button", { name: "Turn off incognito chat" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".composer__active-modes")).toContainText("Incognito on");
    await expect(page.locator(".privacy-badge")).toHaveCount(0);
    await sendMessage(page, "Private question");
    await expect(page.getByText("Replied without saved sources.")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("conversation")).toBeNull();
    await expect(page.getByRole("button", { name: "Remember this" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save to notes" })).toHaveCount(0);
    await expect(page.locator(".source-row--memory")).toHaveCount(0);

    await page.getByRole("button", { name: "History" }).click();
    const dialog = page.getByRole("dialog", { name: "Conversation history" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("No conversations yet. Start a new chat.")).toBeVisible();
    await dialog.getByRole("button", { name: "Close history" }).click();
    await page.getByRole("button", { name: "Turn off incognito chat" }).click();
    await expect(page.getByRole("button", { name: "Start incognito chat" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(page.locator(".privacy-badge")).toHaveCount(0);
    await expect(page.locator(".topbar")).not.toContainText("Private");
    await expect.poll(() => state.conversations.length).toBe(0);
    await expectNoHorizontalOverflow(page);
  });

  test("renames, pins, archives, and deletes conversations from history", async ({ page }) => {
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
    await page.getByRole("button", { name: "History" }).click();
    const dialog = page.getByRole("dialog", { name: "Conversation history" });
    await expect(dialog).toBeVisible();
    const historyList = dialog.locator(".history-list");
    await expect(historyList).toContainText("Kitchen plans");
    await expect(historyList).toContainText("Garden notes");
    await dialog.getByRole("combobox", { name: "Search conversations" }).fill("garden");
    await expect(historyList).not.toContainText("Kitchen plans");
    await dialog.getByRole("combobox", { name: "Search conversations" }).fill("");
    await expect(historyList).toContainText("Kitchen plans");
    await openHistoryActions(page, "Garden notes");
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const renameInput = dialog.getByRole("textbox", { name: "Conversation title" });
    await expect(renameInput).toBeFocused();
    await renameInput.press("Escape");
    await expect(renameInput).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Actions for Garden notes" })).toBeFocused();
    await openHistoryActions(page, "Garden notes");
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await dialog.getByRole("textbox", { name: "Conversation title" }).fill("Garden plan");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(historyList).toContainText("Garden plan");
    await openHistoryActions(page, "Garden plan");
    await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
    await expect(historyList).toContainText("Pinned");
    await openHistoryActions(page, "Garden plan");
    await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
    await dialog.getByRole("radio", { name: "Archived", exact: true }).click();
    await expect(dialog.locator(".history-title").filter({ hasText: "Garden plan" })).toBeVisible();
    await openHistoryActions(page, "Garden plan");
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(dialog.locator(".history-title").filter({ hasText: "Garden plan" })).toHaveCount(
      0,
    );
    await dialog.getByRole("button", { name: "Close history" }).click();
    await expectNoHorizontalOverflow(page);
  });

  test("RC3 deletes all archived chats beyond the loaded page", async ({ page }) => {
    const state = createMockApiState({ conversationPageSize: 1 });
    const survivor = addMockConversation(state, "Active survivor");
    const firstArchived = addMockConversation(state, "Archived first");
    firstArchived.archivedAt = "2026-12-16T10:00:00.000Z";
    const secondArchived = addMockConversation(state, "Archived second");
    secondArchived.archivedAt = "2026-12-17T10:00:00.000Z";
    await installMockApi(page, state);
    const countRequest = trackRequests(page);
    await page.addInitScript(
      (drafts: string[]) => {
        for (let index = 0; index < drafts.length; index += 2) {
          localStorage.setItem(
            `refrisson.draft.v2.user-1.conversation.${drafts[index]}`,
            JSON.stringify({ text: drafts[index + 1] ?? "", revision: `seed-${drafts[index]}` }),
          );
        }
      },
      [
        survivor.id,
        "Survivor draft",
        firstArchived.id,
        "First archived draft",
        secondArchived.id,
        "Second archived draft",
      ],
    );

    await page.goto(`/?conversation=${secondArchived.id}`);
    await expect(page.getByRole("heading", { name: "Archived second" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(
      "Second archived draft",
    );
    await page.getByRole("button", { name: "History" }).click();
    const dialog = page.getByRole("dialog", { name: "Conversation history" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Delete all archived chats" })).toHaveCount(0);
    await dialog.getByRole("radio", { name: "Archived", exact: true }).click();
    await expect(
      dialog.locator(".history-title").filter({ hasText: "Archived second" }),
    ).toBeVisible();
    await expect(
      dialog.locator(".history-title").filter({ hasText: "Archived first" }),
    ).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Load more" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Delete all archived chats" })).toBeVisible();

    await dialog.getByRole("combobox", { name: "Search conversations" }).fill("Archived");
    await expect(dialog.getByRole("button", { name: "Delete all archived chats" })).toHaveCount(0);
    await dialog.getByRole("combobox", { name: "Search conversations" }).fill("");
    await expect(dialog.getByRole("button", { name: "Delete all archived chats" })).toBeVisible();

    await dialog.getByRole("button", { name: "Delete all archived chats" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    expect(countRequest("/api/conversations/archived")).toBe(0);
    await expect(
      dialog.locator(".history-title").filter({ hasText: "Archived second" }),
    ).toBeVisible();

    state.failDeleteArchivedConversations = true;
    await dialog.getByRole("button", { name: "Delete all archived chats" }).click();
    await slideToConfirm(page, "Slide to delete all archived chats");
    await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText(
      "Could not delete archived chats.",
    );
    await expect(
      dialog.locator(".history-title").filter({ hasText: "Archived second" }),
    ).toBeVisible();
    expect(countRequest("/api/conversations/archived")).toBe(1);
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(dialog).toBeVisible();

    state.failDeleteArchivedConversations = false;
    await dialog.getByRole("button", { name: "Delete all archived chats" }).click();
    await slideToConfirm(page, "Slide to delete all archived chats");
    await expect(dialog.getByText("No archived conversations.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Load more" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Delete all archived chats" })).toHaveCount(0);
    expect(countRequest("/api/conversations/archived")).toBe(2);
    await dialog.getByRole("button", { name: "Close history" }).click();

    expect(new URL(page.url()).searchParams.get("conversation")).toBeNull();
    const storage = await page.evaluate(
      (ids) => ({
        drafts: ids.map((id) => {
          const raw = localStorage.getItem(`refrisson.draft.v2.user-1.conversation.${id}`);
          return raw ? (JSON.parse(raw) as { text?: string }).text : null;
        }),
        last: localStorage.getItem("refrisson.lastConversation.v2.user-1"),
      }),
      [firstArchived.id, secondArchived.id, survivor.id],
    );
    expect(storage.drafts).toEqual([null, null, "Survivor draft"]);
    expect(storage.last).toBeNull();

    await page.getByRole("button", { name: "History" }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: "Active", exact: true }).click();
    await dialog
      .locator(".history-item")
      .filter({ hasText: "Active survivor" })
      .locator(".history-open")
      .click();
    await expect(page.getByRole("heading", { name: "Active survivor" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(
      "Survivor draft",
    );
    await expectNoHorizontalOverflow(page);
  });

  test("retries failed older-message and history page loads", async ({ page }) => {
    const state = createMockApiState({ messagePageSize: 2, conversationPageSize: 1 });
    addMockConversation(state, "Older chat");
    const messages: MockMessage[] = Array.from({ length: 4 }, (_, index) => ({
      id: `paged-message-${index + 1}`,
      conversationId: "conversation-2",
      role: index % 2 === 0 ? "user" : "assistant",
      content: `Message ${index + 1}`,
      status: "complete",
      model: index % 2 === 0 ? null : "opencode-go/deepseek-v4.1-flash",
      sequence: index + 1,
      citations: [],
      feedback: null,
      createdAt: new Date(Date.parse("2026-12-16T10:00:00.000Z") + index * 1000).toISOString(),
      updatedAt: new Date(Date.parse("2026-12-16T10:00:00.000Z") + index * 1000).toISOString(),
    }));
    const current = addMockConversation(state, "Long thread", messages);
    await installMockApi(page, state);

    let failOlder = true;
    await page.route(/\/api\/conversations\/[^/]+\/messages\?/, async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === "GET" && url.searchParams.get("cursor") && failOlder) {
        failOlder = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Could not load older messages." }),
        });
        return;
      }
      await route.fallback();
    });
    let failHistoryMore = true;
    await page.route(/\/api\/conversations\?/, async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === "GET" && url.searchParams.get("cursor") && failHistoryMore) {
        failHistoryMore = false;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Could not load more conversations." }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto(`/?conversation=${current.id}`);
    await expect(page.getByText("Message 4", { exact: true })).toBeVisible();
    await expect(page.getByText("Message 1", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Load older messages" }).click();
    const olderError = page.locator(".load-older-error");
    await expect(olderError).toContainText("Could not load older messages.");
    await olderError.getByRole("button", { name: "Try again" }).click();
    await expect(olderError).toHaveCount(0);
    await expect(page.getByText("Message 1", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Load older messages" })).toHaveCount(0);

    await page.getByRole("button", { name: "History" }).click();
    const dialog = page.getByRole("dialog", { name: "Conversation history" });
    await expect(dialog).toBeVisible();
    const historyList = dialog.locator(".history-list");
    await expect(historyList).toContainText("Long thread");
    await expect(historyList).not.toContainText("Older chat");
    await dialog.getByRole("button", { name: "Load more" }).click();
    const historyError = dialog.locator(".history-load-more-error");
    await expect(historyError).toContainText("Could not load more conversations.");
    await historyError.getByRole("button", { name: "Try again" }).click();
    await expect(historyError).toHaveCount(0);
    await expect(historyList).toContainText("Older chat");
    await expect(dialog.getByRole("button", { name: "Load more" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close history" }).click();
    await expectNoHorizontalOverflow(page);
  });

  test("saves appearance and credentials, then guards account deletion", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    const dark = page.getByRole("radio", { name: "Dark", exact: true });
    await dark.click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .toBe("dark");
    const solid = page.getByRole("switch", { name: "Use solid surfaces" });
    await solid.click();
    await expect(solid).toHaveAttribute("aria-checked", "true");
    await expectNoHorizontalOverflow(page);

    await showSettingsSection(page, "Providers");
    const providerPanel = page.locator('section[aria-labelledby="provider-title"]');
    await providerPanel.getByLabel("Provider", { exact: true }).fill("opencode-go");
    await providerPanel.getByLabel("API key", { exact: true }).fill("sk-test-secret-1234");
    await providerPanel.getByRole("button", { name: "Save credential" }).click();
    const credentialItem = providerPanel
      .locator(".settings-item")
      .filter({ hasText: "opencode-go" });
    await expect(credentialItem).toBeVisible();
    await expect(providerPanel.getByText("•••• 1234")).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => `${JSON.stringify(localStorage)}${JSON.stringify(sessionStorage)}`),
      )
      .not.toContain("sk-test-secret-1234");
    await providerPanel.getByRole("button", { name: "Test", exact: true }).click();
    await expect(
      providerPanel.getByText(/Test passed for opencode-go ending in 1234/),
    ).toBeVisible();
    const checksPanel = page.locator('section[aria-labelledby="model-checks-title"]');
    await expect(
      checksPanel.getByRole("combobox", { name: "Check provider", exact: true }),
    ).toBeVisible();
    await checksPanel.getByRole("button", { name: "Run model checks" }).click();
    await expect(checksPanel.getByText("6 of 6 checks passed")).toBeVisible();
    await expect(checksPanel.locator(".model-check")).toHaveCount(6);
    await providerPanel.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await expect(providerPanel.getByText("No provider credentials saved yet.")).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await showSettingsSection(page, "Data");
    const deletePanel = page.locator('section[aria-labelledby="delete-account-title"]');
    await deletePanel.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(state.signedIn).toBe(true);

    await page.evaluate(() => localStorage.setItem("refrisson.delete-test", "1"));
    await deletePanel.getByRole("button", { name: "Delete account" }).click();
    await slideToConfirm(page, "Slide to delete account permanently");
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(state.signedIn).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem("refrisson.delete-test"))).toBeNull();
    await expectNoHorizontalOverflow(page);
  });

  test("RC3 keeps chat Markdown ink/regular weight and chat chrome clear across themes and viewports", async ({
    page,
  }, testInfo) => {
    const conversationId = "conversation-rc3-markdown";
    const markdown = [
      "## Heading level two",
      "",
      "Body paragraph with **strong**, *emphasis*, ~~deleted~~, `inline code`, and [a link](https://example.test/doc).",
      "",
      "- Bullet one",
      "  - Nested bullet",
      "- Bullet two",
      "",
      "1. First ordered item",
      "2. Second ordered item",
      "",
      "> Quoted paragraph stays reading ink.",
      "",
      "| Column A | Column B |",
      "| --- | --- |",
      "| cell one | cell two |",
      "",
      "| # | Words |",
      "|---|---|---|",
      "| 1-10 | the, be, to |",
      "| 11-20 | it, for, not |",
      "",
      "```js",
      "const answer = 42;",
      "```",
      "",
      ...Array.from({ length: 18 }, (_, index) => `Long paragraph ${index + 1} for thread scroll.`),
    ].join("\n");
    const message: MockMessage = {
      id: "assistant-rc3-markdown",
      conversationId,
      role: "assistant",
      content: markdown,
      status: "complete",
      model: "opencode-go/test",
      sequence: 2,
      citations: [],
      feedback: null,
      createdAt: "2026-12-16T09:00:00.000Z",
      updatedAt: "2026-12-16T09:00:00.000Z",
    };
    const state = createMockApiState();
    state.conversations.push({
      id: conversationId,
      title: "RC3 markdown",
      incognito: false,
      provider: null,
      model: null,
      autoApproveProposals: false,
      thinkingLevel: null,
      contextTokens: null,
      contextWindow: null,
      compacted: false,
      pinnedAt: null,
      archivedAt: null,
      createdAt: "2026-12-16T09:00:00.000Z",
      updatedAt: "2026-12-16T09:00:00.000Z",
    });
    state.messages[conversationId] = [message];
    await installMockApi(page, state);
    await page.addInitScript(() => {
      if (!window.localStorage.getItem("refrisson.theme")) {
        window.localStorage.setItem("refrisson.theme", "light");
      }
    });
    await page.goto(`/?conversation=${conversationId}`);
    const answer = page.locator(".assistant-answer--chat").first();
    await expect(answer).toBeVisible();
    await expect(answer.locator("td", { hasText: "1-10" })).toBeVisible();
    await expect(answer.locator("th", { hasText: "Words" })).toBeVisible();
    const sizes =
      testInfo.project.name === "webkit-phone"
        ? [
            { width: 390, height: 844 },
            { width: 844, height: 390 },
          ]
        : [
            { width: 1280, height: 800 },
            { width: 900, height: 650 },
            { width: 640, height: 400 },
          ];
    await page.setViewportSize(requiredValue(sizes[0], "viewport size"));

    const checkMarkdown = async (theme: "light" | "dark") => {
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      const computed = await answer.evaluate((root) => {
        const rootStyle = getComputedStyle(root);
        const selector =
          "p, li, h1, h2, h3, h4, h5, h6, blockquote, th, td, a, strong, em, del, s, code, pre, span, mark";
        const leaves = [root, ...root.querySelectorAll(selector)].map((element) => {
          const style = getComputedStyle(element);
          return {
            tag: element.tagName,
            className: element.className,
            color: style.color,
            fontWeight: style.fontWeight,
            opacity: style.opacity,
          };
        });
        const markers = [...root.querySelectorAll("li")].map((element) => {
          const style = getComputedStyle(element, "::marker");
          return {
            color: style.color,
            fontWeight: style.fontWeight || "400",
          };
        });
        const headingSizes = [...root.querySelectorAll("h1, h2, h3, h4, h5, h6")].map(
          (element) => getComputedStyle(element).fontSize,
        );
        return {
          color: rootStyle.color,
          fontWeight: rootStyle.fontWeight,
          leaves,
          markers,
          headingSizes,
          linkUnderline: root.querySelector("a")
            ? getComputedStyle(root.querySelector("a") as Element).textDecorationLine
            : "",
        };
      });
      expect(computed.fontWeight).toBe("400");
      const offenders = computed.leaves.filter(
        (leaf) =>
          leaf.color !== computed.color ||
          leaf.fontWeight !== "400" ||
          Number(leaf.opacity) < 0.999,
      );
      expect(offenders, `${theme} leaves`).toEqual([]);
      const markerOffenders = computed.markers.filter(
        (marker) => marker.color !== computed.color || marker.fontWeight !== "400",
      );
      expect(markerOffenders, `${theme} markers`).toEqual([]);
      expect(computed.linkUnderline).toContain("underline");
      expect(computed.headingSizes.length).toBeGreaterThan(0);
    };

    const checkLayout = async () => {
      const layout = await page.evaluate(() => {
        const toolbar = document.querySelector(".chat-toolbar");
        const topbar = document.querySelector(".topbar");
        const thread = document.querySelector(".thread-scroll");
        if (!toolbar || !topbar || !thread) return null;
        const buttons = [...toolbar.querySelectorAll("button, [role='button'], a")].filter(
          (element) => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          },
        );
        const threadStyle = getComputedStyle(thread);
        const topbarRect = topbar.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const threadRect = thread.getBoundingClientRect();
        return {
          topbarTop: topbarRect.top,
          topbarBottom: topbarRect.bottom,
          toolbarTop: toolbarRect.top,
          toolbarBottom: toolbarRect.bottom,
          toolbarHeight: toolbarRect.height,
          threadTop: threadRect.top,
          buttons: buttons.map((element) => {
            const rect = element.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
            );
            return {
              label: element.textContent?.trim() ?? "",
              top: rect.top,
              bottom: rect.bottom,
              height: rect.height,
              width: rect.width,
              hit: hit === element || element.contains(hit) || Boolean(hit?.contains(element)),
            };
          }),
          threadMask: threadStyle.maskImage || threadStyle.webkitMaskImage,
          toolbarMask:
            getComputedStyle(toolbar).maskImage || getComputedStyle(toolbar).webkitMaskImage,
          documentScrollHeight: document.documentElement.scrollHeight,
          bodyScrollHeight: document.body.scrollHeight,
          innerHeight: window.innerHeight,
          scrollY: window.scrollY,
          threadScrollHeight: thread.scrollHeight,
          threadClientHeight: thread.clientHeight,
        };
      });
      expect(layout).not.toBeNull();
      if (!layout) return;
      expect(layout.toolbarTop).toBeGreaterThanOrEqual(layout.topbarBottom - 0.5);
      expect(layout.toolbarHeight).toBeLessThanOrEqual(52);
      expect(layout.threadTop).toBeGreaterThanOrEqual(layout.toolbarBottom - 0.5);
      expect(layout.buttons.length).toBeGreaterThanOrEqual(2);
      for (const button of layout.buttons) {
        expect(button.height).toBeGreaterThanOrEqual(44);
        expect(button.top).toBeGreaterThanOrEqual(layout.toolbarTop - 0.5);
        expect(button.bottom).toBeLessThanOrEqual(layout.toolbarBottom + 0.5);
        expect(button.hit, button.label).toBe(true);
      }
      expect(layout.threadMask).toContain("gradient");
      expect(layout.toolbarMask).toBe("none");
      expect(layout.documentScrollHeight).toBeLessThanOrEqual(layout.innerHeight + 1);
      expect(layout.bodyScrollHeight).toBeLessThanOrEqual(layout.innerHeight + 1);
      expect(layout.scrollY).toBe(0);
      expect(layout.threadScrollHeight).toBeGreaterThan(layout.threadClientHeight);
      const threadScrollTop = await page.locator(".thread-scroll").evaluate((element) => {
        element.scrollTop = 140;
        return element.scrollTop;
      });
      expect(threadScrollTop).toBeGreaterThan(0);
      const rootStill = await page.evaluate(() => ({
        scrollY: window.scrollY,
        documentTop: document.documentElement.scrollTop,
        bodyTop: document.body.scrollTop,
      }));
      expect(rootStill).toEqual({ scrollY: 0, documentTop: 0, bodyTop: 0 });
    };

    await checkMarkdown("light");
    await checkLayout();
    await captureScreen(page, testInfo.outputPath("rc3-chat-light.png"));
    await page.evaluate(() => window.localStorage.setItem("refrisson.theme", "dark"));
    await page.reload();
    await expect(answer).toBeVisible();
    await checkMarkdown("dark");
    await checkLayout();
    await captureScreen(page, testInfo.outputPath("rc3-chat-dark.png"));
    for (const size of sizes.slice(1)) {
      await page.setViewportSize(size);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await checkLayout();
      await captureScreen(page, testInfo.outputPath(`rc3-chat-${size.width}x${size.height}.png`));
    }
  });

  test("RC3 expands the composer without moving Send or Stop", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();

    const geometry = () =>
      page.evaluate(() => {
        const box = (selector: string) => {
          const rect = document.querySelector(selector)?.getBoundingClientRect();
          return rect
            ? {
                top: rect.top,
                bottom: rect.bottom,
                left: rect.left,
                right: rect.right,
                height: rect.height,
                width: rect.width,
              }
            : null;
        };
        return {
          composer: box(".composer"),
          toggle: box(".composer__toggle"),
          send: box('[aria-label="Send message"]'),
          stop: box('[aria-label="Stop reply"]'),
          input: box("#chat-message"),
          tall: document.querySelector(".composer")?.classList.contains("composer--tall") ?? false,
          radius: (() => {
            const el = document.querySelector(".composer__toggle");
            return el ? getComputedStyle(el).borderTopLeftRadius : "";
          })(),
        };
      });

    const toggle = page.getByRole("button", { name: "Show chat tools" });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveText("");
    const compact = await geometry();
    expect(compact.toggle).not.toBeNull();
    expect(Math.abs((compact.toggle?.width ?? 0) - 44)).toBeLessThanOrEqual(1);
    expect(Math.abs((compact.toggle?.height ?? 0) - 44)).toBeLessThanOrEqual(1);
    expect(Math.abs((compact.toggle?.top ?? 0) - (compact.send?.top ?? 0))).toBeLessThanOrEqual(2);
    expect(compact.tall).toBe(false);

    const input = page.getByRole("textbox", { name: "Message", exact: true });
    await input.fill("line one\nline two\nline three\nline four\nline five");
    await expect.poll(async () => (await geometry()).tall).toBe(true);
    const tall = await geometry();
    expect((tall.toggle?.bottom ?? 0) <= (tall.send?.top ?? 0) + 1).toBe(true);
    expect(
      Math.abs((tall.composer?.bottom ?? 0) - (compact.composer?.bottom ?? 0)),
    ).toBeLessThanOrEqual(2);
    expect(Math.abs((tall.send?.bottom ?? 0) - (compact.send?.bottom ?? 0))).toBeLessThanOrEqual(2);
    await expect(input).toBeFocused();

    await input.fill("x");
    await expect.poll(async () => (await geometry()).tall).toBe(false);

    await input.fill(
      "A long wrapping draft about the garden fence paint colour and the watering rota for next week in the greenhouse",
    );
    await expect.poll(async () => (await geometry()).tall).toBe(true);

    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(async () => (await geometry()).tall).toBe(true);
    await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 800 });
    await input.fill(Array.from({ length: 40 }, (_, i) => `draft line ${i + 1}`).join("\n"));
    await expect
      .poll(async () => {
        const g = await geometry();
        return g.input?.height ?? 0;
      })
      .toBeGreaterThan(200);
    const desktop = await geometry();
    expect(desktop.input?.height ?? 999).toBeLessThanOrEqual(242);
    expect(Math.abs((desktop.toggle?.top ?? 0) - (desktop.send?.top ?? 0))).toBeLessThanOrEqual(2);

    state.gateNextSend = true;
    await page.setViewportSize({ width: 390, height: 844 });
    await input.fill("Slow question");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    await input.fill("line one\nline two\nline three\nline four\nline five");
    await expect.poll(async () => (await geometry()).tall).toBe(true);
    const streamingTall = await geometry();
    expect((streamingTall.toggle?.bottom ?? 0) <= (streamingTall.stop?.top ?? 0) + 1).toBe(true);
    await page.getByRole("button", { name: "Stop reply" }).click();
    await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  });

  test("RC3 hides each proposal shortcut when its own queue is empty", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);
    const shortcut = page.getByRole("link", { name: "Review pending proposals" });

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    await expect(shortcut).toHaveCount(0);
    await page.goto("/memory");
    await expect(shortcut).toHaveCount(0);

    state.pendingNoteProposals.push({
      id: "note-prop-1",
      action: "create",
      title: "Garden plan",
      body: "Paint the fence.",
      tags: ["garden"],
      reason: "User asked to save a note",
      status: "pending",
      createdAt: "2026-12-16T09:00:00.000Z",
    });
    await page.goto("/notes");
    await expect(shortcut).toBeVisible();
    await expect(shortcut).toHaveAttribute("href", "/proposals?kind=note");
    await page.goto("/memory");
    await expect(shortcut).toHaveCount(0);

    await page.goto("/proposals?kind=note");
    await expect(page.getByRole("heading", { name: "Note proposals (1)" })).toBeVisible();
    await page.getByRole("checkbox", { name: /^Create note · Garden plan$/ }).click();
    await page.getByRole("button", { name: "Dismiss selected" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Dismiss selected" }).click();
    await expect(page.locator("[data-proposal-id]")).toHaveCount(0);

    await page.goto("/notes");
    await expect(shortcut).toHaveCount(0);

    state.pendingProposals.push({
      id: "memory-prop-1",
      action: "create",
      text: "The shed key is in the kitchen.",
      reason: "User asked to remember",
      status: "pending",
      createdAt: "2026-12-16T10:00:00.000Z",
    });
    await page.goto("/memory");
    await expect(shortcut).toBeVisible();
    await expect(shortcut).toHaveAttribute("href", "/proposals?kind=memory");
    await page.goto("/notes");
    await expect(shortcut).toHaveCount(0);
  });

  test("RC3 filters notes by evidence", async ({ page }) => {
    const baseTime = "2026-12-18T12:00:00.000Z";
    function seedNote(id: string, title: string, epistemic: MockNote["epistemic"]): MockNote {
      return {
        id,
        title,
        body: `${title} body.`,
        tags: [],
        sourceUrl: null,
        sourceMessageId: null,
        epistemic,
        status: "active",
        reviewBy: null,
        createdAt: baseTime,
        updatedAt: baseTime,
      };
    }
    const state = createMockApiState({
      notes: [
        seedNote("note-verified", "Verified garden plan", "verified"),
        seedNote("note-opinion", "Opinion garden idea", "opinion"),
        seedNote("note-plain", "Plain garden note", null),
      ],
    });
    await installMockApi(page, state);

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    const openNote = (title: string) => page.getByRole("button", { name: new RegExp(title) });
    await expect(openNote("Verified garden plan")).toBeVisible();
    await expect(openNote("Plain garden note")).toBeVisible();

    const chooseEvidence = async (current: string, item: string) => {
      await page.getByRole("button", { name: `Evidence: ${current}` }).click();
      await page.getByRole("menuitemradio", { name: item }).click();
      await page.keyboard.press("Escape");
    };

    await chooseEvidence("All", "Verified");
    await expect(page.getByRole("heading", { name: "Active verified notes" })).toBeVisible();
    await expect(openNote("Verified garden plan")).toBeVisible();
    await expect(openNote("Opinion garden idea")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Evidence: Verified" })).toBeVisible();

    await chooseEvidence("Verified", "No evidence set");
    await expect(
      page.getByRole("heading", { name: "Active notes with no evidence set" }),
    ).toBeVisible();
    await expect(openNote("Plain garden note")).toBeVisible();
    await expect(openNote("Verified garden plan")).toHaveCount(0);

    await chooseEvidence("None", "Assumption");
    await expect(page.getByText("No matching notes")).toBeVisible();

    await chooseEvidence("Assumption", "All evidence");
    await expect(page.getByRole("heading", { name: "Active notes" })).toBeVisible();
    await expect(openNote("Opinion garden idea")).toBeVisible();
  });

  test("RC3 gives note tags their own phone row", async ({ page }, testInfo) => {
    const baseTime = "2026-12-18T12:00:00.000Z";
    const reviewBy = "2027-01-15T12:00:00.000Z";
    function seedNote(
      id: string,
      title: string,
      tags: string[],
      noteReviewBy: string | null,
    ): MockNote {
      return {
        id,
        title,
        body: `${title} body.`,
        tags,
        sourceUrl: null,
        sourceMessageId: null,
        epistemic: null,
        status: "active",
        reviewBy: noteReviewBy,
        createdAt: baseTime,
        updatedAt: baseTime,
      };
    }
    const state = createMockApiState({
      notes: [
        seedNote("note-tagged-dated", "Tagged dated note", ["garden", "spring"], reviewBy),
        seedNote("note-long-tag", "Long tag note", ["a".repeat(32)], reviewBy),
        seedNote("note-date-only", "Date only note", [], reviewBy),
        seedNote("note-tags-only", "Tags only note", ["solo"], null),
      ],
    });
    await installMockApi(page, state);

    const card = (title: string) => page.locator(".note-card").filter({ hasText: title });
    const expectDatesAtBottom = async (title: string) => {
      const tags = await requiredBox(card(title).locator(".note-card__tags"));
      const date = await requiredBox(card(title).locator(".note-review-date"));
      const updated = await requiredBox(card(title).locator(".note-card__date"));
      // Dates sit at the card bottom below badges/tags: Updated left, Review by right.
      expect(updated.y).toBeGreaterThanOrEqual(tags.y + tags.height - 1);
      expect(date.y).toBeGreaterThanOrEqual(tags.y + tags.height - 1);
      expect(date.x + date.width).toBeGreaterThan(updated.x + updated.width);
    };

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    await expect(card("Tagged dated note")).toBeVisible();
    await expectDatesAtBottom("Tagged dated note");
    await expectDatesAtBottom("Long tag note");
    await expect(card("Date only note").locator(".note-review-date")).toBeVisible();
    await expect(card("Date only note").locator(".note-card__tags")).toHaveCount(0);
    await expect(card("Tags only note").locator(".note-card__tags")).toBeVisible();
    await expect(card("Tags only note").locator(".note-review-date")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 320, height: 844 });
    await expectDatesAtBottom("Tagged dated note");
    await expectDatesAtBottom("Long tag note");
    await expectNoHorizontalOverflow(page);

    // iPhone emulation keeps the phone layout viewport at desktop window
    // sizes, so desktop-row assertions only run in the desktop project.
    if (testInfo.project.name === "webkit-desktop") {
      await page.setViewportSize({ width: 1280, height: 800 });
      const desktopUpdated = await requiredBox(
        card("Tagged dated note").locator(".note-card__date"),
      );
      const desktopDate = await requiredBox(card("Tagged dated note").locator(".note-review-date"));
      const desktopTags = await requiredBox(card("Tagged dated note").locator(".note-card__tags"));
      expect(Math.abs(desktopDate.y - desktopUpdated.y)).toBeLessThan(desktopDate.height);
      expect(desktopDate.x).toBeGreaterThan(desktopUpdated.x + desktopUpdated.width);
      expect(desktopUpdated.y).toBeGreaterThanOrEqual(desktopTags.y + desktopTags.height - 1);
      await expect(card("Date only note").locator(".note-card__tags")).toHaveCount(0);
      await expect(card("Date only note").locator(".note-review-date")).toBeVisible();
      await expect(card("Tags only note").locator(".note-review-date")).toHaveCount(0);
      await expect(card("Tags only note").locator(".note-card__tags")).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
  });

  test("RC3 resizes while streaming both proposal types, confirms both, and keeps cards inside the thread", async ({
    page,
  }, testInfo) => {
    const state = createMockApiState();
    const conversation = addMockConversation(state, "RC3 proposal layout");
    state.replyText = Array.from(
      { length: 60 },
      (_, index) => `Streaming reply paragraph ${index + 1} with enough text to scroll the thread.`,
    ).join("\n\n");
    state.memoryToolProposal = {
      action: "create",
      text: "The guest room curtain is linen.",
      reason: "Confirmed in chat",
    };
    state.noteToolProposal = {
      action: "create",
      title: "Curtain care",
      body: "Wash the linen curtain cold and line dry.",
      tags: ["home"],
      reason: "Worth keeping",
    };
    state.gateNextSend = true;
    await installMockApi(page, state);
    await page.goto(`/?conversation=${conversation.id}`);
    await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
    const viewport = requiredValue(page.viewportSize(), "viewport");
    await sendMessage(page, "Remember the curtain and save a care note.");
    await expect.poll(() => state.pendingStream !== null).toBe(true);
    await page.setViewportSize({
      width: Math.max(360, viewport.width - 70),
      height: Math.max(360, viewport.height - 90),
    });
    completeMockPendingStream(state);
    const memoryCard = page.locator('.thread-scroll [data-proposal-id="proposal-1"]');
    const noteCard = page.locator('.thread-scroll [data-proposal-id="note-proposal-1"]');
    await expect(memoryCard).toBeVisible();
    await expect(noteCard).toBeVisible();
    await expect(memoryCard.getByRole("link", { name: "Review in Proposals" })).toHaveAttribute(
      "href",
      /kind=memory/,
    );
    await expect(noteCard.getByRole("link", { name: "Review in Proposals" })).toHaveAttribute(
      "href",
      /kind=note/,
    );
    expect(await page.locator('.thread-scroll [data-proposal-id="proposal-1"]').count()).toBe(1);
    expect(await page.locator('.thread-scroll [data-proposal-id="note-proposal-1"]').count()).toBe(
      1,
    );
    expect(
      await page.evaluate(() => {
        const thread = document.querySelector(".thread-scroll");
        const cards = [...document.querySelectorAll("[data-proposal-id]")];
        return cards.length >= 2 && cards.every((card) => thread?.contains(card));
      }),
    ).toBe(true);

    const checkChrome = async () => {
      const result = await page.evaluate(() => {
        const topbar = document.querySelector(".topbar");
        const toolbar = document.querySelector(".chat-toolbar");
        if (!topbar || !toolbar) return null;
        const buttons = [...toolbar.querySelectorAll("button, [role='button'], a")].filter(
          (element) => element.getBoundingClientRect().height > 0,
        );
        const topbarRect = topbar.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        return {
          topbarBottom: topbarRect.bottom,
          toolbarTop: toolbarRect.top,
          toolbarBottom: toolbarRect.bottom,
          toolbarHeight: toolbarRect.height,
          buttons: buttons.map((button) => {
            const rect = button.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
            );
            return {
              top: rect.top,
              bottom: rect.bottom,
              height: rect.height,
              hit: hit === button || button.contains(hit) || Boolean(hit?.contains(button)),
            };
          }),
          doc: document.documentElement.scrollHeight,
          body: document.body.scrollHeight,
          inner: window.innerHeight,
          scrollY: window.scrollY,
        };
      });
      expect(result).not.toBeNull();
      if (!result) return;
      expect(result.toolbarTop).toBeGreaterThanOrEqual(result.topbarBottom - 0.5);
      expect(result.toolbarHeight).toBeLessThanOrEqual(52);
      for (const button of result.buttons) {
        expect(button.top).toBeGreaterThanOrEqual(result.toolbarTop - 0.5);
        expect(button.bottom).toBeLessThanOrEqual(result.toolbarBottom + 0.5);
        expect(button.height).toBeGreaterThanOrEqual(44);
        expect(button.hit).toBe(true);
      }
      expect(result.doc).toBeLessThanOrEqual(result.inner + 1);
      expect(result.body).toBeLessThanOrEqual(result.inner + 1);
      expect(result.scrollY).toBe(0);
    };
    await checkChrome();
    await memoryCard.getByRole("button", { name: "Save memory" }).click();
    await noteCard.getByRole("button", { name: "Save note" }).click();
    await expect.poll(() => state.memories.length).toBe(1);
    await expect.poll(() => state.notes.length).toBe(1);
    expect(state.memories[0]?.text).toBe("The guest room curtain is linen.");
    expect(state.notes[0]?.title).toBe("Curtain care");
    await page.setViewportSize(viewport);
    await checkChrome();
    await captureScreen(page, testInfo.outputPath(`rc3-proposals-${testInfo.project.name}.png`));
  });

  test("RC3 reviews proposal deep links, load more, sparse metadata, failures, drafts, and badges", async ({
    page,
  }) => {
    const baseTime = Date.parse("2026-12-16T09:00:00.000Z");
    const noteProposals: MockNoteProposal[] = Array.from({ length: 52 }, (_, index) => ({
      id: `note-pending-${index}`,
      action: "create" as const,
      title: `Proposal ${index}`,
      body: `Body ${index}`,
      tags: ["rc3"],
      reason: "Batch fixture",
      status: "pending" as const,
      createdAt: new Date(baseTime + index * 60_000).toISOString(),
    }));
    noteProposals.push({
      id: "note-meta-only",
      action: "update" as const,
      targetNoteId: "note-meta-target",
      targetTitle: "Meta target",
      title: "Meta target",
      body: "Existing body",
      tags: ["existing"],
      changedFields: [],
      noteStatus: "archived",
      epistemic: "verified",
      reviewBy: "2027-02-01T00:00:00.000Z",
      reason: "Archive with evidence",
      status: "pending" as const,
      createdAt: new Date(baseTime + 100 * 60_000).toISOString(),
    });
    const state = createMockApiState({ pendingNoteProposals: noteProposals });
    state.notes.push({
      id: "note-meta-target",
      title: "Meta target",
      body: "Existing body",
      tags: ["existing"],
      sourceUrl: null,
      sourceMessageId: null,
      epistemic: "assumption",
      status: "active",
      reviewBy: null,
      createdAt: "2026-12-16T08:00:00.000Z",
      updatedAt: "2026-12-16T08:00:00.000Z",
    });
    state.failProposalIds = ["note-pending-51"];
    await installMockApi(page, state);

    await page.goto("/");
    await expect(page.locator(".side-nav .side-link")).toHaveCount(4);
    await expect(page.locator(".bottom-dock .dock-link")).toHaveCount(4);
    await expect(page.getByRole("link", { name: /Proposals/ })).toHaveCount(0);
    await page.goto("/memory");
    await expect(page.getByRole("link", { name: "Review pending proposals" })).toHaveCount(0);
    await page.goto("/notes");
    await expect(page.getByRole("link", { name: "Review pending proposals" })).toHaveAttribute(
      "href",
      "/proposals?kind=note",
    );
    await page.goto("/proposals?kind=note");
    await expect(page.locator("[data-proposal-id]")).toHaveCount(50);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect(page.locator("[data-proposal-id]")).toHaveCount(53);
    await expect(page.locator(".proposals-bulk-bar")).toContainText("0 of 53 selected");
    await expect(page.getByRole("button", { name: "Confirm selected" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Dismiss selected" })).toBeDisabled();
    const metaRow = page.locator('[data-proposal-id="note-meta-only"]');
    await expect(metaRow).toBeVisible();
    await expect(metaRow.locator("input[id^='proposal-note-title-']")).toHaveCount(0);
    await expect(metaRow.locator("textarea[id^='proposal-note-body-']")).toHaveCount(0);
    await expect(metaRow.getByRole("combobox", { name: /^Status \(/ })).toContainText("Archived");
    await expect(metaRow.getByRole("combobox", { name: /^Evidence \(/ })).toContainText("Verified");
    // The oldest pending row is on page two; the deep link requests it directly and focuses it.
    await page.goto("/proposals?kind=note&id=note-pending-0");
    const oldestRow = page.locator('[data-proposal-id="note-pending-0"]');
    await expect(oldestRow).toBeVisible();
    await expect(oldestRow).toBeFocused();

    // A draft on a still-pending row survives a refresh signal while an independent failure is shown.
    const failingRow = page.locator('[data-proposal-id="note-pending-51"]');
    await expect(failingRow).toBeVisible();
    await expect(failingRow.getByRole("checkbox")).not.toBeChecked();
    const failingTitle = failingRow.locator("input[id^='proposal-note-title-']");
    await failingTitle.fill("Draft kept after failure");
    await failingRow.getByRole("combobox", { name: /^Status \(/ }).click();
    await page.getByRole("option", { name: "Stale", exact: true }).click();
    const successRow = page.locator('[data-proposal-id="note-pending-50"]');
    await failingRow.getByRole("checkbox").check();
    await successRow.getByRole("checkbox").check();
    await expect(page.locator(".proposals-bulk-bar")).toContainText("2 of 53 selected");
    await page.getByRole("button", { name: "Confirm selected" }).click();
    const confirmDialog = page.getByRole("alertdialog");
    await expect(confirmDialog).toContainText("Confirm 2 selected proposals?");
    await expect(confirmDialog).toContainText("This applies 2 new notes.");
    await confirmDialog.getByRole("button", { name: "Confirm selected" }).click();
    await expect(failingRow.getByRole("alert")).toContainText("failed to save");
    await expect(confirmDialog).toContainText("Could not confirm 1 proposal.");
    await confirmDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(failingRow.getByRole("alert")).toContainText("failed to save");
    await expect(failingRow.locator("input[id^='proposal-note-title-']")).toHaveValue(
      "Draft kept after failure",
    );
    await expect(successRow).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("refrisson:refresh")));
    await expect(failingRow.locator("input[id^='proposal-note-title-']")).toHaveValue(
      "Draft kept after failure",
    );
    await expect(failingRow.getByRole("alert")).toContainText("failed to save");
    state.failProposalIds = [];
    await page.goto("/proposals?kind=note&id=note-meta-only");
    const metaDeep = page.locator('[data-proposal-id="note-meta-only"]');
    await expect(metaDeep).toBeVisible();
    await metaDeep.getByRole("combobox", { name: /^Status \(/ }).click();
    await page.getByRole("option", { name: "Stale", exact: true }).click();
    await metaDeep.getByRole("combobox", { name: /^Evidence \(/ }).click();
    await page.getByRole("option", { name: "Opinion", exact: true }).click();
    await metaDeep.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Confirm selected" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm selected" }).click();
    await expect(metaDeep).toHaveCount(0);
    await expect
      .poll(() => state.notes.find((note) => note.id === "note-meta-target")?.status)
      .toBe("stale");
    const updatedMeta = state.notes.find((note) => note.id === "note-meta-target");
    expect(updatedMeta?.epistemic).toBe("opinion");
    expect(updatedMeta?.reviewBy).toBe("2027-02-01T00:00:00.000Z");
    expect(updatedMeta?.body).toBe("Existing body");

    // A missing deep link shows the reviewed/finished notice and keeps the queue usable.
    await page.goto("/proposals?kind=memory&id=missing-proposal");
    await expect(page.getByText(/no longer pending/i)).toBeVisible();
  });

  test("RC3 fills standalone viewport without document scroll and only shifts for the keyboard", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
      const target = new EventTarget();
      const fake = Object.assign(target, {
        scale: 1,
        height: window.innerHeight,
        width: window.innerWidth,
        offsetTop: 0,
        offsetLeft: 0,
        pageTop: 0,
        pageLeft: 0,
      });
      Object.defineProperty(window, "visualViewport", { configurable: true, value: fake });
      (window as unknown as { __fakeVisualViewport?: typeof fake }).__fakeVisualViewport = fake;
    });
    const state = createMockApiState();
    await installMockApi(page, state);
    await page.goto("/");
    const frame = page.locator(".app-frame");
    await expect(frame).toBeVisible();
    const layoutHeight = await page.evaluate(() => {
      const fake = (
        window as unknown as {
          __fakeVisualViewport: EventTarget & { height: number; width: number; offsetTop: number };
        }
      ).__fakeVisualViewport;
      fake.height = window.innerHeight;
      fake.width = window.innerWidth;
      fake.offsetTop = 0;
      fake.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
      return window.innerHeight;
    });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.standalone))
      .toBe("true");
    const initialFrame = await requiredBox(frame);
    expect(Math.round(initialFrame.height)).toBe(Math.round(layoutHeight));
    expect(Math.round(initialFrame.y)).toBe(0);
    const baseline = await frame.evaluate((element) => ({
      position: getComputedStyle(element).position,
      inlineHeight: element.style.getPropertyValue("--app-visible-height"),
      inlineTop: element.style.getPropertyValue("--app-visible-top"),
    }));
    expect(baseline).toEqual({ position: "fixed", inlineHeight: "", inlineTop: "" });
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
      layoutHeight,
    );
    await page.evaluate(() => {
      window.scrollTo(0, 240);
      document.scrollingElement?.scrollTo?.(0, 240);
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    // Visual-viewport scroll noise (safe-area/toolbar/bounce reports) must not size or pan the frame.
    await page.evaluate(async () => {
      const fake = (
        window as unknown as { __fakeVisualViewport: EventTarget & { offsetTop: number } }
      ).__fakeVisualViewport;
      fake.offsetTop = 28;
      fake.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
      const { promise, resolve } = Promise.withResolvers<void>();
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      await promise;
    });
    expect(
      await frame.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return {
          height: Math.round(rect.height),
          y: Math.round(rect.y),
          inlineHeight: element.style.getPropertyValue("--app-visible-height"),
          inlineTop: element.style.getPropertyValue("--app-visible-top"),
        };
      }),
    ).toEqual({
      height: Math.round(layoutHeight),
      y: 0,
      inlineHeight: "",
      inlineTop: "",
    });
    await page.evaluate(() => {
      const fake = (
        window as unknown as { __fakeVisualViewport: EventTarget & { offsetTop: number } }
      ).__fakeVisualViewport;
      fake.offsetTop = 0;
      fake.dispatchEvent(new Event("resize"));
    });

    // A visual viewport shortened by safe areas (WebKit's viewport-fit=cover report)
    // must not shrink the shell; only a real keyboard-sized collapse does.
    await page.evaluate(async () => {
      const fake = (window as unknown as { __fakeVisualViewport: EventTarget & { height: number } })
        .__fakeVisualViewport;
      fake.height = window.innerHeight - 62;
      fake.dispatchEvent(new Event("resize"));
      const { promise, resolve } = Promise.withResolvers<void>();
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      await promise;
    });
    expect(
      await frame.evaluate((element) => ({
        height: Math.round(element.getBoundingClientRect().height),
        inlineHeight: element.style.getPropertyValue("--app-visible-height"),
      })),
    ).toEqual({ height: Math.round(layoutHeight), inlineHeight: "" });
    await page.evaluate(() => {
      const fake = (window as unknown as { __fakeVisualViewport: EventTarget & { height: number } })
        .__fakeVisualViewport;
      fake.height = window.innerHeight;
      fake.dispatchEvent(new Event("resize"));
    });

    const dock =
      testInfo.project.name === "webkit-phone"
        ? page.locator(".bottom-dock")
        : page.locator(".side-rail");
    await expect(dock).toBeVisible();
    const initialDock = await requiredBox(dock);

    await page.locator("#chat-message").focus();
    await page.evaluate(() => {
      const fake = (
        window as unknown as {
          __fakeVisualViewport: EventTarget & { height: number; offsetTop: number };
        }
      ).__fakeVisualViewport;
      fake.height = Math.max(320, window.innerHeight - 230);
      fake.offsetTop = 36;
      fake.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
    });
    const shrunk = await page.evaluate(() => ({
      height: (window as unknown as { __fakeVisualViewport: { height: number } })
        .__fakeVisualViewport.height,
      offsetTop: (window as unknown as { __fakeVisualViewport: { offsetTop: number } })
        .__fakeVisualViewport.offsetTop,
    }));
    await expect
      .poll(() =>
        frame.evaluate((element) => element.style.getPropertyValue("--app-visible-height")),
      )
      .toBe(`${Math.round(shrunk.height)}px`);
    await expect
      .poll(() => frame.evaluate((element) => element.style.getPropertyValue("--app-visible-top")))
      .toBe(`${shrunk.offsetTop}px`);
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--keyboard-inset").trim(),
        ),
      )
      .toBe(`${Math.round(layoutHeight - shrunk.offsetTop - shrunk.height)}px`);
    const shrunkFrame = await requiredBox(frame);
    expect(Math.round(shrunkFrame.height)).toBe(Math.round(shrunk.height));
    expect(Math.round(shrunkFrame.y)).toBe(Math.round(initialFrame.y + shrunk.offsetTop));

    await page.evaluate(() => {
      const fake = (
        window as unknown as {
          __fakeVisualViewport: EventTarget & { height: number; offsetTop: number };
        }
      ).__fakeVisualViewport;
      fake.height = window.innerHeight;
      fake.offsetTop = 0;
      fake.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
    });
    await expect
      .poll(() =>
        frame.evaluate((element) => element.style.getPropertyValue("--app-visible-height")),
      )
      .toBe("");
    await expect
      .poll(() => frame.evaluate((element) => element.style.getPropertyValue("--app-visible-top")))
      .toBe("");
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--keyboard-inset").trim(),
        ),
      )
      .toBe("");
    const restoredFrame = await requiredBox(frame);
    const restoredDock = await requiredBox(dock);
    expect(Math.round(restoredFrame.height)).toBe(Math.round(layoutHeight));
    expect(Math.round(restoredFrame.y)).toBe(0);
    expect(Math.round(restoredDock.y)).toBe(Math.round(initialDock.y));
    expect(Math.round(restoredDock.height)).toBe(Math.round(initialDock.height));

    // Layout-resizing path: innerHeight itself shrinks while the visual
    // viewport reports the shrunk height, so the frame must not be resized
    // again; only the keyboard-active marker (dock hidden) applies.
    await page.locator("#chat-message").focus();
    await page.evaluate(() => {
      const original = window.innerHeight;
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        get: () => original - 230,
      });
      const fake = (window as unknown as { __fakeVisualViewport: { height: number } })
        .__fakeVisualViewport;
      fake.height = original - 230;
      window.dispatchEvent(new Event("resize"));
    });
    await expect
      .poll(() => frame.evaluate((element) => element.getAttribute("data-keyboard-active")))
      .toBe("true");
    await expect
      .poll(() =>
        frame.evaluate((element) => element.style.getPropertyValue("--app-visible-height")),
      )
      .toBe("");
    await page.evaluate(() => {
      const current = window.innerHeight + 230;
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        get: () => current,
      });
      const fake = (window as unknown as { __fakeVisualViewport: { height: number } })
        .__fakeVisualViewport;
      fake.height = current;
      window.dispatchEvent(new Event("resize"));
    });
    await expect
      .poll(() => frame.evaluate((element) => element.getAttribute("data-keyboard-active")))
      .toBeNull();

    await page.evaluate(() => {
      const fake = (window as unknown as { __fakeVisualViewport: EventTarget & { scale: number } })
        .__fakeVisualViewport;
      fake.scale = 2;
      fake.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
    });
    await expect
      .poll(() =>
        frame.evaluate((element) => element.style.getPropertyValue("--app-visible-height")),
      )
      .toBe("");
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--keyboard-inset").trim(),
        ),
      )
      .toBe("");
  });

  test("RC4 unfolded composer stays usable above the keyboard in both viewport modes", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
      const target = new EventTarget();
      const fake = Object.assign(target, {
        scale: 1,
        height: window.innerHeight,
        width: window.innerWidth,
        offsetTop: 0,
        offsetLeft: 0,
        pageTop: 0,
        pageLeft: 0,
      });
      Object.defineProperty(window, "visualViewport", { configurable: true, value: fake });
      (window as unknown as { __fakeVisualViewport?: typeof fake }).__fakeVisualViewport = fake;
    });
    const state = createMockApiState({
      credentials: [
        {
          id: "00000000-0000-4000-8000-000000000401",
          provider: "opencode-go",
          lastFour: "1234",
          algorithm: "aes-256-gcm",
          keyVersion: 1,
          createdAt: "2026-12-16T09:00:00.000Z",
          lastUsedAt: null,
        },
      ],
    });
    const chat = addMockConversation(state, "RC4 history chat", [
      {
        id: "rc4-history-1",
        conversationId: "conversation-2",
        role: "assistant",
        content: "Earlier answer with enough history to scroll.",
        status: "complete",
        model: "opencode-go/test",
        sequence: 2,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
    ]);
    await installMockApi(page, state);
    await page.goto(`/?conversation=${chat.id}`);
    await expect(page.getByText("Earlier answer with enough history to scroll.")).toBeVisible();
    await openChatTools(page);
    const input = page.locator("#chat-message");
    if (testInfo.project.name === "webkit-phone") {
      const composer = page.locator(".composer");
      await input.fill("short");
      await expect(composer).not.toHaveClass(/composer--tall/);
      await input.fill("short\nnext line");
      const tallFromShort = await composer.evaluate((element) =>
        element.classList.contains("composer--tall"),
      );
      await input.fill("short\nnext line\nthird line");
      await expect(composer).toHaveClass(/composer--tall/);
      await input.fill("short\nnext line");
      const tallFromTall = await composer.evaluate((element) =>
        element.classList.contains("composer--tall"),
      );
      expect(tallFromShort).toBe(tallFromTall);
    }
    await input.fill("line one\nline two\nline three");
    await input.focus();
    const geometry = () =>
      page.evaluate(() => {
        const rect = (sel: string) => {
          const r = document.querySelector(sel)?.getBoundingClientRect();
          return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null;
        };
        const send = document.querySelector('[aria-label="Send message"]');
        const sr = send?.getBoundingClientRect();
        const hit = sr
          ? document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2)
          : null;
        return {
          frame: rect(".app-frame"),
          composer: rect(".composer"),
          input: rect("#chat-message"),
          send: sr ? { top: sr.top, bottom: sr.bottom } : null,
          sendHit: hit === send || send?.contains(hit ?? null),
          scrollY: window.scrollY,
          value: (document.querySelector("#chat-message") as HTMLTextAreaElement | null)?.value,
        };
      });
    const setFake = (height: number, offsetTop: number) =>
      page.evaluate(
        ([h, o]) => {
          const fake = (
            window as unknown as {
              __fakeVisualViewport: EventTarget & { height: number; offsetTop: number };
            }
          ).__fakeVisualViewport;
          fake.height = h;
          fake.offsetTop = o;
          fake.dispatchEvent(new Event("resize"));
          window.dispatchEvent(new Event("resize"));
        },
        [height, offsetTop] as const,
      );
    // Visual-only path: layout height stays 844, visual viewport shrinks to 320 at offset 36.
    await setFake(320, 36);
    await expect.poll(async () => (await geometry()).frame?.bottom ?? 0).toBeGreaterThan(300);
    await expect
      .poll(async () => {
        const g = await geometry();
        return g.frame && Math.round(g.frame.top) === 36 && Math.round(g.frame.bottom) === 356;
      })
      .toBe(true);
    const visual = await geometry();
    expect(visual.scrollY).toBe(0);
    expect(visual.value).toContain("line three");
    expect(visual.input?.bottom ?? 999).toBeLessThanOrEqual(356);
    expect(visual.send?.bottom ?? 999).toBeLessThanOrEqual(356);
    expect(visual.sendHit).toBe(true);
    await expect(page.locator(".bottom-dock")).toBeHidden();
    await expect(input).toBeFocused();
    if (testInfo.project.name === "webkit-phone") {
      const toolsToggle = page.getByRole("button", { name: /^(Hide|Show) chat tools/ });
      await toolsToggle.click();
      await expect(input).toBeFocused();
      await toolsToggle.click();
      await expect(input).toBeFocused();
      const extraStyle = await page.locator(".composer__extra").evaluate((element) => {
        const style = getComputedStyle(element);
        return { overflowY: style.overflowY, touchAction: style.touchAction };
      });
      expect(extraStyle.overflowY).toBe("hidden");
      expect(extraStyle.touchAction).toBe("pan-x");
    }
    // Restore, then layout-resizing path: innerHeight itself shrinks.
    await setFake(844, 0);
    if (testInfo.project.name === "webkit-phone") {
      await expect.poll(() => page.locator(".bottom-dock").isVisible()).toBe(true);
    }
    const originalViewport = page.viewportSize() ?? { width: 390, height: 844 };
    const shrunkHeight = originalViewport.height - 230;
    await page.setViewportSize({ width: 390, height: shrunkHeight });
    await page.evaluate((height) => {
      const fake = (
        window as unknown as {
          __fakeVisualViewport: EventTarget & { height: number; offsetTop: number };
        }
      ).__fakeVisualViewport;
      fake.height = height;
      fake.offsetTop = 0;
      fake.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
    }, shrunkHeight);
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.querySelector(".app-frame")?.getAttribute("data-keyboard-active"),
        ),
      )
      .toBe("true");
    const layout = await geometry();
    expect(layout.scrollY).toBe(0);
    expect(layout.input?.bottom ?? 999).toBeLessThanOrEqual(shrunkHeight);
    expect(layout.send?.bottom ?? 999).toBeLessThanOrEqual(shrunkHeight);
    expect(layout.sendHit).toBe(true);
    await page.setViewportSize(originalViewport);
    await expect(page.locator(".bottom-dock")).toBeHidden();
    await expect(input).toBeFocused();
  });

  test("RC4 desktop citation list caps at five and swaps in a selected bead", async ({
    page,
  }, testInfo) => {
    const state = createMockApiState();
    const citations = Array.from({ length: 8 }, (_, i) => ({
      id: `web-${i + 1}`,
      index: i + 1,
      kind: "web" as const,
      title: `Source title ${i + 1}`,
      meta: "example.com",
      snippet: `Snippet ${i + 1}`,
      url: `https://example.com/source-${i + 1}`,
    }));
    const chat = addMockConversation(state, "RC4 citations", [
      {
        id: "rc4-citation-answer",
        conversationId: "conversation-1",
        role: "assistant",
        content: "Points one [1] two [2] three [3] four [4] five [5] six [6] and eight [8].",
        status: "complete",
        model: "opencode-go/test",
        sequence: 1,
        citations,
        feedback: null,
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
    ]);
    await installMockApi(page, state);
    await page.goto(`/?conversation=${chat.id}`);
    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible();
    const showSources = shelf.getByRole("button", { name: "Show sources" });
    if (await showSources.isVisible()) await showSources.click();
    const rows = shelf.locator(".source-row");
    if (testInfo.project.name === "webkit-desktop") {
      await expect(rows).toHaveCount(5);
      await expect(shelf.getByRole("button", { name: "Load 3 more sources" })).toBeVisible();
      await expect(shelf.locator('[data-source-id="web-8"]')).toHaveCount(0);
      await page.getByRole("button", { name: /Open source 8:/ }).click();
      await expect(shelf.locator('[data-source-id="web-8"]')).toBeVisible();
      await expect(shelf.locator('[data-source-id="web-5"]')).toHaveCount(0);
      await expect(shelf.locator('[data-source-id="web-8"] .source-row__toggle')).toBeFocused();
      await shelf.getByRole("button", { name: "Load 3 more sources" }).click();
      await expect(rows).toHaveCount(8);
      await shelf.getByRole("button", { name: "Show fewer sources" }).click();
      await expect(rows).toHaveCount(5);
      await expect(shelf.locator('[data-source-id="web-8"]')).toHaveCount(0);
    } else {
      // Phone keeps the mentioned-citation selection (seven markers here).
      await expect(rows).toHaveCount(7);
      await expect(shelf.locator('[data-source-id="web-8"]')).toBeVisible();
    }
  });

  test("RC4 mobile Zen mode enters from the toolbar and swipe and exits cleanly", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
    });
    const state = createMockApiState();
    const messages: MockMessage[] = Array.from({ length: 6 }, (_, i) => ({
      id: `rc4-zen-${i + 1}`,
      conversationId: "conversation-1",
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Zen history message ${i + 1} with enough text to make the thread scroll.`,
      status: "complete",
      model: i % 2 === 0 ? null : "opencode-go/test",
      sequence: i + 1,
      citations: [],
      feedback: null,
      createdAt: "2026-12-16T09:00:00.000Z",
      updatedAt: "2026-12-16T09:00:00.000Z",
    }));
    const chat = addMockConversation(state, "RC4 Zen chat", messages);
    await installMockApi(page, state);
    await page.goto(`/?conversation=${chat.id}`);
    await expect(
      page.getByText("Zen history message 6 with enough text to make the thread scroll."),
    ).toBeVisible();
    if (testInfo.project.name === "webkit-desktop") {
      await expect(page.getByRole("button", { name: "Enter Zen mode" })).toHaveCount(0);
      return;
    }
    const input = page.locator("#chat-message");
    await input.fill("draft kept in zen");
    await page.getByRole("button", { name: "Enter Zen mode" }).click();
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toBeVisible();
    await expect(page.locator(".bottom-dock")).toBeHidden();
    await expect(page.locator(".chat-toolbar")).toBeHidden();
    await expect(input).toHaveValue("draft kept in zen");
    await page.reload();
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toBeVisible();
    // Scrolling from below the top back to the very top exits Zen.
    await page.evaluate(() => {
      const thread = document.querySelector<HTMLElement>(".thread-scroll");
      if (!thread) return;
      thread.scrollTop = 240;
      thread.dispatchEvent(new Event("scroll"));
      thread.scrollTop = 0;
      thread.dispatchEvent(new Event("scroll"));
    });
    await expect(page.locator(".bottom-dock")).toBeVisible();
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toHaveCount(0);
    // Swipe down on non-interactive header space enters; horizontal does not.
    const swipe = (dx: number, dy: number, pointerType = "touch") =>
      page.evaluate(
        ([moveX, moveY, kind]) => {
          const header = document.querySelector(".topbar");
          if (!header) return;
          header.dispatchEvent(
            new PointerEvent("pointerdown", {
              pointerId: 9,
              pointerType: kind,
              clientX: 100,
              clientY: 100,
              bubbles: true,
            }),
          );
          header.dispatchEvent(
            new PointerEvent("pointermove", {
              pointerId: 9,
              pointerType: kind,
              clientX: moveX,
              clientY: moveY,
              bubbles: true,
            }),
          );
          header.dispatchEvent(
            new PointerEvent("pointerup", {
              pointerId: 9,
              pointerType: kind,
              clientX: moveX,
              clientY: moveY,
              bubbles: true,
            }),
          );
        },
        [100 + dx, 100 + dy, pointerType] as const,
      );
    await swipe(90, 8);
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toHaveCount(0);
    await swipe(0, 80, "mouse");
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toHaveCount(0);
    await swipe(10, 70);
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toBeVisible();
    await page.getByRole("button", { name: "Exit Zen mode" }).click();
    await expect(page.locator("[data-zen-focus]")).toBeFocused();
    await expect(page.locator(".bottom-dock")).toBeVisible();
    await expect(input).toHaveValue("draft kept in zen");
  });

  test("RC4 Zen stays open while typing and tools toggle keeps focus", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
      const target = new EventTarget();
      const fake = Object.assign(target, {
        scale: 1,
        height: window.innerHeight,
        width: window.innerWidth,
        offsetTop: 0,
        offsetLeft: 0,
        pageTop: 0,
        pageLeft: 0,
      });
      Object.defineProperty(window, "visualViewport", { configurable: true, value: fake });
      (window as unknown as { __fakeVisualViewport?: typeof fake }).__fakeVisualViewport = fake;
    });
    const state = createMockApiState();
    const history: MockMessage[] = Array.from({ length: 6 }, (_, i) => ({
      id: `rc4-zen-keyboard-${i + 1}`,
      conversationId: "conversation-1",
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Zen keyboard message ${i + 1} with enough text to scroll the thread.`,
      status: "complete",
      model: i % 2 === 0 ? null : "opencode-go/test",
      sequence: i + 1,
      citations: [],
      feedback: null,
      createdAt: "2026-12-16T09:00:00.000Z",
      updatedAt: "2026-12-16T09:00:00.000Z",
    }));
    const chat = addMockConversation(state, "RC4 Zen keyboard chat", history);
    await installMockApi(page, state);
    await page.goto(`/?conversation=${chat.id}`);
    await expect(
      page.getByText("Zen keyboard message 6 with enough text to scroll the thread."),
    ).toBeVisible();
    if (testInfo.project.name === "webkit-desktop") {
      await expect(page.getByRole("button", { name: "Enter Zen mode" })).toHaveCount(0);
      return;
    }
    const input = page.locator("#chat-message");
    await input.fill("typing in zen");
    await page.getByRole("button", { name: "Enter Zen mode" }).click();
    await input.focus();
    const setFake = (height: number, offsetTop: number) =>
      page.evaluate(
        ([h, o]) => {
          const fake = (
            window as unknown as {
              __fakeVisualViewport: EventTarget & { height: number; offsetTop: number };
            }
          ).__fakeVisualViewport;
          fake.height = h;
          fake.offsetTop = o;
          fake.dispatchEvent(new Event("resize"));
          window.dispatchEvent(new Event("resize"));
        },
        [height, offsetTop] as const,
      );
    await setFake(320, 36);
    await expect(page.locator(".app-frame")).toHaveAttribute("data-keyboard-active", "true");
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toBeVisible();
    await page.evaluate(() => {
      const thread = document.querySelector<HTMLElement>(".thread-scroll");
      if (!thread) return;
      thread.scrollTop = 0;
      thread.dispatchEvent(new Event("scroll"));
    });
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toBeVisible();
    const toolsToggle = page.getByRole("button", { name: /^(Show|Hide) chat tools/ });
    await toolsToggle.tap();
    await expect(input).toBeFocused();
    await expect(page.locator(".app-frame")).toHaveAttribute("data-keyboard-active", "true");
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toBeVisible();
    await toolsToggle.tap();
    await expect(input).toBeFocused();
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toBeVisible();
    await setFake(844, 0);
    await expect(page.getByRole("button", { name: "Exit Zen mode" })).toHaveCount(0);
    await expect(input).toHaveValue("typing in zen");
  });

  test("RC4 installed-mobile streaming follows the answer end marker, desktop does not", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
    });
    const history: MockMessage[] = Array.from({ length: 8 }, (_, i) => ({
      id: `rc4-stream-${i + 1}`,
      conversationId: "conversation-1",
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Stream history ${i + 1} ${"with trailing words to fill lines. ".repeat(6)}`,
      status: "complete",
      model: i % 2 === 0 ? null : "opencode-go/test",
      sequence: i + 1,
      citations: [],
      feedback: null,
      createdAt: "2026-12-16T09:00:00.000Z",
      updatedAt: "2026-12-16T09:00:00.000Z",
    }));
    const state = createMockApiState();
    const chat = addMockConversation(state, "RC4 streaming chat", history);
    await installMockApi(page, state);
    await page.goto(`/?conversation=${chat.id}`);
    await expect(page.locator("#chat-message")).toBeVisible();
    const userId = "slow-user-1";
    const assistantId = "slow-assistant-1";
    await page.evaluate(
      ({ conversationId, slowUserId, slowAssistantId }) => {
        const encoder = new TextEncoder();
        let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
        const body = new ReadableStream<Uint8Array>({
          start(next) {
            controller = next;
          },
        });
        type SlowStream = { push: (event: unknown) => void; close: () => void };
        (window as unknown as { __slowStream?: SlowStream }).__slowStream = {
          push(event) {
            controller?.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          },
          close() {
            controller?.close();
          },
        };
        const originalFetch = window.fetch.bind(window);
        window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
          const url =
            typeof input === "string"
              ? input
              : input instanceof Request
                ? input.url
                : input.toString();
          const method = (
            init?.method ?? (input instanceof Request ? input.method : "GET")
          ).toUpperCase();
          if (method === "POST" && url === `/api/conversations/${conversationId}/messages`) {
            return Promise.resolve(
              new Response(body, {
                status: 200,
                headers: {
                  "Content-Type": "text/event-stream",
                  "x-user-message-id": slowUserId,
                  "x-assistant-message-id": slowAssistantId,
                  "x-model": "opencode-go/test",
                },
              }),
            );
          }
          return originalFetch(input, init);
        }) as typeof fetch;
      },
      { conversationId: chat.id, slowUserId: userId, slowAssistantId: assistantId },
    );
    const push = (event: unknown) =>
      page.evaluate((payload) => {
        (
          window as unknown as { __slowStream: { push: (event: unknown) => void } }
        ).__slowStream.push(payload);
      }, event);
    let streamClosed = false;
    const closeStream = async () => {
      if (streamClosed) return;
      streamClosed = true;
      await page
        .evaluate(() => {
          (window as unknown as { __slowStream: { close: () => void } }).__slowStream.close();
        })
        .catch(() => undefined);
    };
    const latest = page.getByRole("button", { name: "Jump to latest" });
    const markerInView = () =>
      page.evaluate(() => {
        const thread = document.querySelector(".thread-scroll")?.getBoundingClientRect();
        const marker = document.querySelector("[data-stream-end-marker]")?.getBoundingClientRect();
        if (!thread || !marker) return false;
        return marker.bottom <= thread.bottom + 1 && marker.bottom >= thread.top;
      });
    const answerInView = () =>
      page.evaluate(() => {
        const thread = document.querySelector(".thread-scroll");
        const answers = document.querySelectorAll(".assistant-answer");
        const answer = answers[answers.length - 1];
        if (!thread || !answer) return false;
        const threadRect = thread.getBoundingClientRect();
        const answerRect = answer.getBoundingClientRect();
        return answerRect.bottom <= threadRect.bottom + 1 && answerRect.bottom >= threadRect.top;
      });
    const layoutScroll = () =>
      page.evaluate(() => {
        const thread = document.querySelector<HTMLElement>(".thread-scroll");
        if (!thread) return;
        thread.scrollTop = Math.max(0, thread.scrollTop - 10);
        thread.dispatchEvent(new Event("scroll"));
      });
    await page.locator("#chat-message").fill("Streaming question");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("button", { name: "Stop reply" })).toBeVisible();
    const proposal = {
      id: "note-proposal-1",
      action: "create",
      title: "Streaming note",
      body: "Body created after streaming.",
      tags: ["stream"],
      reason: "Worth keeping",
      sourceMessageId: assistantId,
    };
    try {
      await push({
        type: "tool.start",
        toolCallId: "slow-tool-1",
        toolName: "note_write",
        args: { title: "Streaming note" },
      });
      await expect(page.locator(".assistant-turn .tool-steps")).toBeVisible();
      if (testInfo.project.name === "webkit-phone") {
        await layoutScroll();
        await expect(latest).toHaveCount(0);
      }
      const firstChunk =
        "Here is a plan with enough detail to measure the answer end.\n\n- First step with a long line";
      await push({ type: "message.delta", delta: firstChunk });
      await expect(page.getByText("First step with a long line")).toBeVisible();
      if (testInfo.project.name === "webkit-desktop") {
        await expect(page.locator("[data-stream-end-marker]")).toHaveCount(0);
      }
      if (testInfo.project.name === "webkit-phone") {
        await expect(page.locator("[data-stream-end-marker]")).toHaveCount(1);
        await expect.poll(markerInView).toBe(true);
        await expect(latest).toHaveCount(0);
      }
      await push({
        type: "tool.result",
        toolCallId: "slow-tool-1",
        toolName: "note_write",
        isError: false,
        output: "Draft created.",
      });
      if (testInfo.project.name === "webkit-phone") {
        await layoutScroll();
        await expect(latest).toHaveCount(0);
      }
      const secondChunk =
        "\n- Second step with another long line that stays visible while streaming.";
      await push({ type: "message.delta", delta: secondChunk });
      await expect(page.getByText("Second step with another long line")).toBeVisible();
      if (testInfo.project.name === "webkit-phone") {
        await expect(latest).toHaveCount(0);
        await expect.poll(markerInView).toBe(true);
      }
      await push({ type: "note.proposed", proposal });
      if (testInfo.project.name === "webkit-phone") {
        await expect(page.locator('[data-proposal-id="note-proposal-1"]')).toHaveCount(0);
        await expect.poll(markerInView).toBe(true);
        await page.evaluate(() => {
          const thread = document.querySelector<HTMLElement>(".thread-scroll");
          if (!thread) return;
          thread.dispatchEvent(new Event("touchstart", { bubbles: true }));
          thread.scrollTop = Math.max(0, thread.scrollTop - 250);
          thread.dispatchEvent(new Event("scroll"));
        });
        await expect(latest).toBeVisible();
        await latest.click();
        await expect.poll(markerInView).toBe(true);
        await expect(latest).toHaveCount(0);
      }
      const finalText = `${firstChunk}${secondChunk}`;
      const messages = state.messages[chat.id] ?? [];
      messages.push(
        {
          id: userId,
          conversationId: chat.id,
          role: "user",
          content: "Streaming question",
          status: "complete",
          model: null,
          sequence: 9,
          citations: [],
          feedback: null,
          createdAt: "2026-12-16T09:01:00.000Z",
          updatedAt: "2026-12-16T09:01:00.000Z",
        },
        {
          id: assistantId,
          conversationId: chat.id,
          role: "assistant",
          content: finalText,
          status: "complete",
          model: "opencode-go/test",
          sequence: 10,
          citations: [],
          feedback: null,
          createdAt: "2026-12-16T09:01:00.000Z",
          updatedAt: "2026-12-16T09:01:00.000Z",
        },
      );
      state.messages[chat.id] = messages;
      state.pendingNoteProposals.push({
        id: proposal.id,
        action: "create",
        title: proposal.title,
        body: proposal.body,
        tags: proposal.tags,
        reason: proposal.reason,
        sourceMessageId: assistantId,
        status: "pending",
        createdAt: "2026-12-16T09:01:00.000Z",
      });
      await push({ type: "done" });
    } finally {
      await closeStream();
    }
    await expect(page.getByRole("button", { name: "Send message" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.locator("[data-stream-end-marker]")).toHaveCount(0);
    await expect(page.locator('[data-proposal-id="note-proposal-1"]')).toHaveCount(1);
    if (testInfo.project.name === "webkit-phone") {
      await expect.poll(answerInView).toBe(true);
      await expect(latest).toBeVisible();
    }
  });

  test("RC4 mobile note proposal edits inline and saves in one step", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
    });
    const state = createMockApiState();
    const conversation = addMockConversation(state, "RC4 inline proposal chat");
    state.noteToolProposal = {
      action: "create",
      title: "RC4 inline note",
      body: "Body for the inline editor.",
      tags: ["home"],
      reason: "Worth keeping",
    };
    await installMockApi(page, state);
    await page.goto(`/?conversation=${conversation.id}`);
    await sendMessage(page, "Save a note about the inline editor.");
    const card = page.locator('[data-proposal-id="note-proposal-1"]');
    await expect(card).toBeVisible();
    const titleInput = card.getByLabel("Proposed note title");
    await expect(titleInput).toHaveValue("RC4 inline note");
    await expect(card.getByRole("link", { name: "Review in Proposals" })).toBeVisible();
    await page.locator("#chat-message").fill("draft kept while editing");
    await titleInput.fill("RC4 inline note edited");
    await card.getByRole("button", { name: "Save note" }).click();
    await expect.poll(() => state.notes.length).toBe(1);
    expect(state.notes[0]?.title).toBe("RC4 inline note edited");
    await expect(card).toHaveCount(0);
    await expect(page.locator("#chat-message")).toHaveValue("draft kept while editing");
  });

  test("shows update readiness as a dismissible popover without shifting chat", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      const registration = {
        waiting: {},
        addEventListener() {},
        update: async () => {},
      };
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: {
          controller: {},
          register: async () => registration,
        },
      });
    });
    const state = createMockApiState();
    const chat = addMockConversation(state, "RC4 update chat");
    await installMockApi(page, state);
    await page.goto(`/?conversation=${chat.id}`);
    const popover = page.locator(".update-popover");
    await expect(popover).toBeVisible();
    await expect(popover.getByText("Update ready", { exact: true })).toBeVisible();
    const geometry = await page.evaluate(() => {
      const topbar = document.querySelector(".topbar")?.getBoundingClientRect();
      const body = document.querySelector(".app-body")?.getBoundingClientRect();
      const pop = document.querySelector(".update-popover")?.getBoundingClientRect();
      if (!topbar || !body || !pop) return null;
      return {
        topbarBottom: topbar.bottom,
        bodyTop: body.top,
        popTop: pop.top,
        popRight: pop.right,
      };
    });
    expect(geometry).not.toBeNull();
    expect(Math.abs((geometry?.bodyTop ?? 0) - (geometry?.topbarBottom ?? 0))).toBeLessThanOrEqual(
      1,
    );
    expect(geometry?.popTop ?? 0).toBeGreaterThan(geometry?.topbarBottom ?? 0);
    expect(geometry?.popRight ?? 999).toBeLessThanOrEqual(390);
    const toolbarBefore = await page.locator(".chat-toolbar").boundingBox();
    await popover.getByRole("button", { name: "Dismiss update notice" }).click();
    await expect(popover).toHaveCount(0);
    const toolbarAfter = await page.locator(".chat-toolbar").boundingBox();
    expect(toolbarAfter?.y ?? 0).toBeCloseTo(toolbarBefore?.y ?? -1, 1);
  });

  test("RC4 auto-approve follows the account default and chat override", async ({ page }) => {
    const state = createMockApiState();
    state.settings.autoApproveProposals = true;
    const chat = addMockConversation(state, "RC4 auto-approve chat");
    await installMockApi(page, state);
    await page.goto(`/?conversation=${chat.id}`);
    const chip = page.getByText("Auto-approve on", { exact: true });
    const record = () => state.conversations.find((item) => item.id === chat.id);
    const toggle = page.getByRole("button", { name: "Auto-approve proposals" });
    await expect(chip).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const toggleInsets = await page.evaluate(() => {
      const group = document.querySelector(".chat-toolbar .liquid-button-group");
      const auto = document.querySelector(".chat-toolbar__toggle");
      if (!group || !auto) return null;
      const active = getComputedStyle(auto, "::before");
      return {
        top: active.top,
        bottom: active.bottom,
        height: active.height,
        background: active.backgroundColor,
        groupHeight: group.getBoundingClientRect().height,
        toggleHeight: auto.getBoundingClientRect().height,
      };
    });
    expect(toggleInsets?.top).toBe("4px");
    expect(toggleInsets?.bottom).toBe("4px");
    expect(Number.parseFloat(toggleInsets?.height ?? "0")).toBeCloseTo(36, 1);
    expect(toggleInsets?.background).not.toBe("rgba(0, 0, 0, 0)");
    expect(toggleInsets?.groupHeight).toBeCloseTo(44, 1);
    expect(toggleInsets?.toggleHeight).toBeCloseTo(44, 1);
    await toggle.click();
    await expect.poll(() => record()?.autoApproveProposals).toBe(false);
    await expect(chip).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await page.getByRole("button", { name: "Turn on", exact: true }).click();
    await expect.poll(() => record()?.autoApproveProposals).toBeNull();
    await expect(chip).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  test("RC4 related notes insert links and backlinks resolve in the editor", async ({ page }) => {
    const state = createMockApiState();
    const stamp = "2026-12-19T12:00:00.000Z";
    state.notes.push(
      {
        id: "note-rc4-release",
        title: "RC4 release",
        body: "Release body.",
        tags: ["release"],
        sourceUrl: null,
        sourceMessageId: null,
        epistemic: null,
        status: "active",
        reviewBy: null,
        createdAt: stamp,
        updatedAt: stamp,
      },
      {
        id: "note-rc4-roadmap",
        title: "RC4 roadmap",
        body: "Ship per [[RC4 release]] and [[Missing target]].",
        tags: ["release"],
        sourceUrl: null,
        sourceMessageId: null,
        epistemic: null,
        status: "active",
        reviewBy: null,
        createdAt: stamp,
        updatedAt: stamp,
      },
    );
    await installMockApi(page, state);
    await page.goto("/notes?pane=new");
    await page.locator("#note-title-input").fill("Release checklist");
    await page.locator("#note-tags-input").fill("release");
    await page.locator("#note-body-input").fill("Shipping the release build on Friday.");
    const related = page.getByRole("region", { name: "Related notes" });
    await expect(related.getByText("RC4 release")).toBeVisible({ timeout: 10_000 });
    await related.getByRole("button", { name: "Insert link" }).first().click();
    await expect(page.locator("#note-body-input")).toHaveValue(/\[\[RC4 release\]\]/);
    const previewLink = page.locator(
      '.note-preview a[href="/notes?pane=note&id=note-rc4-release"]',
    );
    await expect(previewLink).toBeVisible();
    await expect(previewLink).toHaveText("RC4 release");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect
      .poll(() => state.notes.some((note) => note.title === "Release checklist"))
      .toBe(true);
    await previewLink.click();
    await expect(page).toHaveURL(/pane=note&id=note-rc4-release/);
    await expect(page.locator("#note-title-input")).toHaveValue("RC4 release");
    await expect(page.getByText("Linked from")).toBeVisible();
    await expect(page.getByRole("button", { name: "RC4 roadmap", exact: true })).toBeVisible();
  });

  test("RC3 scrolls the empty chat inside its own thread without scrolling the document", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
    });
    await installMockApi(page, createMockApiState());
    await page.setViewportSize({ width: 390, height: 600 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    const scrolled = await page.evaluate(() => {
      const thread = document.querySelector<HTMLElement>(".thread-scroll");
      if (!thread) return null;
      const overflow = thread.scrollHeight - thread.clientHeight;
      thread.scrollTop = thread.scrollHeight;
      return {
        overflow,
        scrollTop: thread.scrollTop,
        docScrollTop: document.scrollingElement?.scrollTop ?? 0,
        docScrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      };
    });
    expect(scrolled).not.toBeNull();
    expect(scrolled?.overflow).toBeGreaterThan(0);
    expect(scrolled?.scrollTop).toBeGreaterThan(0);
    expect(scrolled?.docScrollTop).toBe(0);
    expect(scrolled?.docScrollHeight).toBeLessThanOrEqual(scrolled?.innerHeight ?? 0);
    const frameRect = await requiredBox(page.locator(".app-frame"));
    expect(Math.round(frameRect.y)).toBe(0);
    expect(Math.round(frameRect.height)).toBe(600);
  });

  test("RC3 opens canonical saved chat links from Markdown in WebKit", async ({ page }) => {
    const state = createMockApiState();
    const current = addMockConversation(state, "Current chat", []);
    const saved = addMockConversation(state, "Saved kitchen chat", [
      {
        id: "assistant-saved-1",
        conversationId: "conversation-2",
        role: "assistant",
        content: "The kitchen pantry shelf is oak.",
        status: "complete",
        model: "opencode-go/test",
        sequence: 2,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
    ]);
    state.replyText = `Open [the saved kitchen chat](/?conversation=${saved.id}) again.`;
    await installMockApi(page, state);
    await page.goto(`/?conversation=${current.id}`);
    await sendMessage(page, "Link back to the pantry chat.");
    const link = page.getByRole("link", { name: "the saved kitchen chat" }).first();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`conversation=${saved.id}`));
    await expect(page.getByText("The kitchen pantry shelf is oak.")).toBeVisible();
  });
  test("Performance: proposal queue shows rows immediately and scopes async work by generation", async ({
    page,
  }) => {
    const countRequest = trackRequests(page);
    const holdNote = Promise.withResolvers<void>();
    const state = createMockApiState({
      holdGetNote: holdNote.promise,
      holdGetNoteIds: ["note-held"],
    });
    state.notes.push(
      {
        id: "note-held",
        title: "Held note",
        body: "Old held body.",
        tags: [],
        sourceUrl: null,
        sourceMessageId: null,
        epistemic: null,
        status: "active",
        reviewBy: null,
        createdAt: "2026-12-16T08:00:00.000Z",
        updatedAt: "2026-12-16T08:00:00.000Z",
      },
      {
        id: "note-fast",
        title: "Fast note",
        body: "Fast old body.",
        tags: [],
        sourceUrl: null,
        sourceMessageId: null,
        epistemic: null,
        status: "active",
        reviewBy: null,
        createdAt: "2026-12-16T08:00:00.000Z",
        updatedAt: "2026-12-16T08:00:00.000Z",
      },
    );
    const hugeBody = Array.from({ length: 2600 }, (_, i) => `l${i}`).join("\n");
    const noteProposal = (id: string, targetNoteId: string, body: string, createdAt: string) => ({
      id,
      action: "update" as const,
      targetNoteId,
      targetTitle: "Note",
      title: "Note",
      body,
      tags: [] as string[],
      changedFields: ["body"] as Array<"body" | "tags" | "title">,
      reason: "test",
      status: "pending" as const,
      createdAt,
    });
    state.pendingNoteProposals.push(
      noteProposal("upd-held-1", "note-held", "New body one.", "2026-12-16T09:00:00.000Z"),
      noteProposal("upd-held-2", "note-held", "New body two.", "2026-12-16T09:01:00.000Z"),
      noteProposal("upd-fast", "note-fast", "Fast new body.", "2026-12-16T09:02:00.000Z"),
      noteProposal("upd-missing", "note-missing", "Missing new.", "2026-12-16T09:03:00.000Z"),
      noteProposal("upd-huge", "note-fast", hugeBody, "2026-12-16T09:04:00.000Z"),
    );
    for (let i = 0; i < 51; i += 1) {
      state.pendingNoteProposals.push({
        id: `filler-${i}`,
        action: "create",
        title: `Filler ${i}`,
        body: `Filler body ${i}`,
        tags: [],
        reason: "filler",
        status: "pending",
        createdAt: "2026-12-16T08:30:00.000Z",
      });
    }
    state.pendingProposals.push({
      id: "mem-1",
      action: "create",
      text: "A pending memory fact.",
      reason: "test",
      status: "pending",
      createdAt: "2026-12-16T09:05:00.000Z",
    });
    await installMockApi(page, state);
    const holdLoadMore = Promise.withResolvers<void>();
    try {
      await page.goto("/proposals?kind=note");
      const heldRow = page.locator('[data-proposal-id="upd-held-1"]');
      await expect(heldRow).toBeVisible();
      await expect(heldRow.getByLabel(/^Body \(/)).toHaveValue("New body one.");
      await expect.poll(() => countRequest("/api/proposals/pending")).toBe(1);
      expect(countRequest("/api/proposals/pending/counts")).toBe(0);
      await expect(page.getByRole("link", { name: /Memory proposals \(1\)/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /Note proposals \(56\)/ })).toBeVisible();
      await expect(heldRow).toContainText("Loading current note");
      await expect(page.locator('[data-proposal-id="upd-fast"]')).toContainText("Fast new body.");
      await heldRow.getByLabel(/^Body \(/).fill("Edited while waiting.");
      await expect.poll(() => countRequest("/api/notes/note-held")).toBe(1);
      await heldRow.getByRole("checkbox").check();
      await heldRow.getByRole("combobox", { name: /^Status \(/ }).click();
      await page.getByRole("option", { name: "Stale", exact: true }).click();
      holdNote.resolve();
      await expect(heldRow.locator(".text-diff__line--add")).toContainText("Edited while waiting.");
      await expect(heldRow.getByLabel(/^Body \(/)).toHaveValue("Edited while waiting.");
      await expect(heldRow.getByRole("checkbox")).toBeChecked();
      await expect(heldRow.getByRole("combobox", { name: /^Status \(/ })).toContainText("Stale");
      await expect(page.locator('[data-proposal-id="upd-missing"]')).toContainText(
        "Could not load the current note for comparison.",
      );
      const hugeRow = page.locator('[data-proposal-id="upd-huge"]');
      await expect(hugeRow).toContainText("Inline diff unavailable for large changes.");
      await expect(hugeRow.getByText("Before", { exact: true })).toBeVisible();
      await expect(hugeRow.getByText("After", { exact: true })).toBeVisible();
      expect((await hugeRow.getByLabel(/^Body \(/).inputValue()).length).toBe(hugeBody.length);
      await heldRow.getByLabel(/^Body \(/).fill("New body one.");
      await heldRow.getByRole("combobox", { name: /^Status \(/ }).click();
      await page.getByRole("option", { name: "Active", exact: true }).click();
      state.holdPendingProposals = holdLoadMore.promise;
      await page.getByRole("button", { name: "Load more" }).click();
      await expect.poll(() => countRequest("/api/proposals/pending")).toBe(2);
      await page.getByRole("link", { name: /Memory proposals/ }).click();
      await expect(page.locator('[data-proposal-id="mem-1"]')).toBeVisible();
      holdLoadMore.resolve();
      state.holdPendingProposals = null;
      await page.waitForTimeout(300);
      await expect(page.locator('[data-proposal-id="upd-held-1"]')).toHaveCount(0);
    } finally {
      holdNote.resolve();
      holdLoadMore.resolve();
    }
  });

  test("Performance: chat hydration and streaming stay decoupled from annotations", async ({
    page,
  }) => {
    const countRequest = trackRequests(page);
    let annotationRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/message-annotations")) annotationRequests += 1;
    });
    const hold = Promise.withResolvers<void>();
    const wideTable =
      "| Alpha column heading | Beta column heading | Gamma column heading |\n| --- | --- | --- |\n| aaaaaaaaaaaaaaaaaaaaaaaaaaaa | bbbbbbbbbbbbbbbbbbbbbbbbbbbb | cccccccccccccccccccccccccccc |";
    const state = createMockApiState({
      holdMessageAnnotations: hold.promise,
      replyText: "Streaming answer [1] with exact text.",
      memoryToolProposal: { text: "Late pending memory fact" },
      memoryCitations: [
        {
          id: "web-1",
          index: 1,
          kind: "memory",
          title: "Source title",
          meta: "public.test",
        },
      ],
    });
    const alpha = addMockConversation(state, "Alpha chat", [
      {
        id: "alpha-user",
        conversationId: "conversation-1",
        role: "user",
        content: "Alpha question",
        status: "complete",
        model: null,
        sequence: 1,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
      {
        id: "alpha-assistant",
        conversationId: "conversation-1",
        role: "assistant",
        content: `Alpha answer.\n\n${wideTable}`,
        status: "complete",
        model: "opencode-go/deepseek-v4.1-flash",
        sequence: 2,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
    ]);
    addMockConversation(state, "Beta chat", [
      {
        id: "beta-user",
        conversationId: "conversation-2",
        role: "user",
        content: "Beta question",
        status: "complete",
        model: null,
        sequence: 1,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
      {
        id: "beta-assistant",
        conversationId: "conversation-2",
        role: "assistant",
        content: "Beta answer.",
        status: "complete",
        model: "opencode-go/deepseek-v4.1-flash",
        sequence: 2,
        citations: [],
        feedback: null,
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
    ]);
    state.notes.push({
      id: "alpha-saved-note",
      title: "Alpha saved",
      body: "Saved alpha body",
      tags: [],
      sourceUrl: null,
      sourceMessageId: "alpha-assistant",
      epistemic: null,
      status: "active",
      reviewBy: null,
      createdAt: "2026-12-16T08:00:00.000Z",
      updatedAt: "2026-12-16T08:00:00.000Z",
    });
    state.pendingProposals.push({
      id: "alpha-memory",
      action: "create",
      text: "Alpha pending memory fact",
      reason: "test",
      status: "pending",
      sourceMessageId: "alpha-assistant",
      createdAt: "2026-12-16T09:01:00.000Z",
    });
    await installMockApi(page, state);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const annotationsPath = `/api/conversations/${alpha.id}/message-annotations`;
    try {
      await page.goto(`/?conversation=${alpha.id}`);
      await expect(page.getByText("Alpha answer.")).toBeVisible();
      await expect.poll(() => countRequest(annotationsPath)).toBe(1);
      const composer = page.getByRole("textbox", { name: "Message", exact: true });
      await expect(composer).toBeEnabled();
      const openViaHistory = async (title: string) => {
        await page.getByRole("button", { name: "History", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Conversation history" });
        await dialog.locator(".history-item", { hasText: title }).locator(".history-open").click();
      };
      const providerBefore = countRequest("/api/providers/credentials");
      await composer.fill("Tell me more");
      await page.getByRole("button", { name: "Send message" }).click();
      await expect(page.getByText(/Streaming answer/)).toBeVisible();
      expect(countRequest("/api/providers/credentials")).toBe(providerBefore);
      await openViaHistory("Beta chat");
      await expect(page.getByText("Beta answer.")).toBeVisible();
      hold.resolve();
      state.holdMessageAnnotations = null;
      await page.waitForTimeout(300);
      await expect(page.getByText("Alpha pending memory fact")).toHaveCount(0);
      await openViaHistory("Alpha chat");
      await expect(page.getByText("Alpha answer.")).toBeVisible();
      const proposalBoxes = page.getByRole("textbox", { name: "Proposed memory text" });
      await expect(proposalBoxes).toHaveCount(2);
      const proposalValues = await Promise.all(
        (await proposalBoxes.all()).map((box) => box.inputValue()),
      );
      expect(proposalValues).toContain("Alpha pending memory fact");
      expect(proposalValues).toContain("Late pending memory fact");
      await expect(page.getByText("Saved to notes.")).toBeVisible();
      await page.evaluate(() => {
        const el = document.querySelector(".table-scroll");
        if (el) {
          (window as unknown as Record<string, unknown>).__perfTable = el;
          el.scrollLeft = 120;
        }
      });
      await page.locator(".citation-bead").first().click();
      await expect(page.locator(".provenance-shelf")).toContainText("Source title");
      const tableState = await page.evaluate(() => {
        const el = document.querySelector(".table-scroll");
        const stored = (window as unknown as Record<string, unknown>).__perfTable;
        return { same: stored === el, scrollLeft: el?.scrollLeft ?? 0 };
      });
      expect(tableState.same).toBe(true);
      expect(tableState.scrollLeft).toBeGreaterThanOrEqual(100);
      const annotationsBefore = countRequest(annotationsPath);
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect.poll(() => countRequest(annotationsPath)).toBeGreaterThan(annotationsBefore);
      await page.getByRole("button", { name: "New chat", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
      const toolsToggle = page.getByRole("button", { name: /^(Show|Hide) chat tools/ });
      if ((await toolsToggle.getAttribute("aria-expanded")) === "false") await toolsToggle.click();
      await page.getByRole("button", { name: "Start incognito chat" }).click();
      const annotationsBeforeIncognito = annotationRequests;
      await page.getByRole("textbox", { name: "Message", exact: true }).fill("Private question");
      await page.getByRole("button", { name: "Send message" }).click();
      await expect(page.getByText(/Streaming answer/)).toBeVisible();
      expect(annotationRequests).toBe(annotationsBeforeIncognito);
    } finally {
      hold.resolve();
    }
  });

  test("Performance: active Settings panels only refresh and Providers data is shared", async ({
    page,
  }) => {
    const countRequest = trackRequests(page);
    const state = createMockApiState({
      credentials: [
        {
          id: "00000000-0000-4000-8000-000000000401",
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
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    });
    const holdSettings = Promise.withResolvers<void>();
    try {
      await page.goto("/settings");
      await expect(page.getByLabel("Display name")).toBeVisible();
      await showSettingsSection(page, "Access");
      await expect(page.locator('section[aria-labelledby="passkeys-title"]')).toBeVisible();
      await showSettingsSection(page, "Providers");
      const checksPanel = page.locator('section[aria-labelledby="model-checks-title"]');
      await expect(
        checksPanel.getByRole("combobox", { name: "Check model", exact: true }),
      ).toContainText("DeepSeek V4.1 Flash");
      await chooseOption(page, "Check model", "DeepSeek V4 Pro");
      await showSettingsSection(page, "Data");
      await page.getByRole("button", { name: "Expand audit log" }).click();
      await showSettingsSection(page, "General");
      await page.getByLabel("Display name").fill("Unsaved Name");
      const settingsBefore = countRequest("/api/settings");
      const modelsBefore = countRequest("/api/models");
      const credentialsBefore = countRequest("/api/providers/credentials");
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect.poll(() => countRequest("/api/settings")).toBe(settingsBefore + 1);
      await page.waitForTimeout(200);
      expect(countRequest("/api/models")).toBe(modelsBefore);
      expect(countRequest("/api/providers/credentials")).toBe(credentialsBefore);
      await expect(page.getByLabel("Display name")).toHaveValue("Unsaved Name");
      await showSettingsSection(page, "Providers");
      await expect.poll(() => countRequest("/api/models")).toBe(modelsBefore + 1);
      await expect(
        checksPanel.getByRole("combobox", { name: "Check model", exact: true }),
      ).toContainText("DeepSeek V4 Pro");
      await expect(page.locator("#settings-general")).toBeHidden();
      expect(await page.locator("#profile").count()).toBe(1);
      const settingsBeforeSave = countRequest("/api/settings");
      const modelsBeforeSave = countRequest("/api/models");
      await page.getByLabel("Provider", { exact: true }).fill("deepseek");
      await page.getByLabel("API key", { exact: true }).fill("sk-test-secret-9999");
      await page.getByRole("button", { name: "Save credential" }).click();
      await expect(page.getByText(/Saved deepseek credential/)).toBeVisible();
      await expect.poll(() => countRequest("/api/settings")).toBe(settingsBeforeSave + 1);
      await expect.poll(() => countRequest("/api/models")).toBe(modelsBeforeSave + 1);
      await page.waitForTimeout(200);
      expect(countRequest("/api/settings")).toBe(settingsBeforeSave + 1);
      expect(countRequest("/api/models")).toBe(modelsBeforeSave + 1);
      state.failModelCatalogOnce = true;
      await showSettingsSection(page, "General");
      await showSettingsSection(page, "Providers");
      const catalogPanel = page.locator('section[aria-labelledby="model-catalog-title"]');
      await expect(catalogPanel).toContainText("Catalog unavailable");
      await expect(
        page
          .locator('section[aria-labelledby="default-model-title"]')
          .getByRole("combobox", { name: "Default provider" }),
      ).toContainText("OpenCode Go");
      await catalogPanel.getByRole("button", { name: "Try again" }).click();
      await expect(catalogPanel.locator(".model-catalog-row").first()).toBeVisible();
      state.holdSettings = holdSettings.promise;
      const settingsBeforeHold = countRequest("/api/settings");
      await showSettingsSection(page, "General");
      await expect.poll(() => countRequest("/api/settings")).toBe(settingsBeforeHold + 1);
      await showSettingsSection(page, "Access");
      holdSettings.resolve();
      state.holdSettings = null;
      await page.waitForTimeout(200);
      await expect(page.locator("#settings-general")).not.toContainText(
        "Could not load profile settings.",
      );
    } finally {
      holdSettings.resolve();
    }
  });

  test("caps the model catalog list and reveals more models on demand", async ({ page }) => {
    const state = createMockApiState({
      catalogProviders: [
        {
          provider: "test-provider",
          name: "Test Provider",
          credentialConfigured: true,
          models: Array.from({ length: 30 }, (_, index) => ({
            id: `model-${index}`,
            name: `Model ${String(index).padStart(2, "0")}`,
            contextWindow: 128_000,
            maxOutputTokens: 8_192,
            cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
          })),
        },
      ],
    });
    await installMockApi(page, state);
    await page.goto("/settings");
    await showSettingsSection(page, "Providers");
    const catalogPanel = page.locator('section[aria-labelledby="model-catalog-title"]');
    await expect(catalogPanel.getByRole("heading", { name: "Model catalog" })).toBeVisible();
    await expect(catalogPanel.locator(".model-catalog-row")).toHaveCount(25);
    await expect(catalogPanel.getByText("Showing 25 of 30 models")).toBeVisible();
    await catalogPanel.getByRole("button", { name: "Show more models" }).click();
    await expect(catalogPanel.locator(".model-catalog-row")).toHaveCount(30);
    await expect(catalogPanel.getByText("Showing 30 of 30 models")).toBeVisible();
    await expect(catalogPanel.getByRole("button", { name: "Show more models" })).toHaveCount(0);
    await catalogPanel.getByLabel("Filter models").fill("Model 01");
    await expect(catalogPanel.locator(".model-catalog-row")).toHaveCount(1);
    await catalogPanel.getByLabel("Filter models").fill("");
    await expect(catalogPanel.locator(".model-catalog-row")).toHaveCount(25);
    await expect(catalogPanel.getByText("Showing 25 of 30 models")).toBeVisible();
    await expectNoHorizontalOverflow(page);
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
  await expectNoHorizontalOverflow(page);
  await context.setOffline(false);
});
