import { expect, type Page, test } from "@playwright/test";
import {
  addMockConversation,
  createMockApiState,
  installMockApi,
  type MockMessage,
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
  await page.getByRole("button", { name: "Show chat settings" }).click();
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
    await openChatTools(page);
    const toggle = page.getByRole("button", { name: "Web search" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await sendMessage(page, "Will it rain on Saturday?");

    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible({ timeout: 10_000 });
    const showSources = shelf.getByRole("button", { name: "Show sources" });
    if (await showSources.isVisible()) await showSources.click();
    const webRow = shelf.locator(".source-row--web");
    await expect(webRow).toContainText("Example Weather — Saturday");
    await webRow.locator(".source-row__toggle").click();
    await expect(webRow.getByText("Light rain from early afternoon.")).toBeVisible();
    await expect(webRow.getByRole("link", { name: "Open source" })).toHaveAttribute(
      "href",
      "https://example.com/weather/saturday",
    );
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
    await expect(shelfAfterReload.getByText("Example Weather — Saturday")).toBeVisible();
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
    await page.getByRole("combobox", { name: "Search memories" }).fill("garden");
    await expect(memoryCard).toBeVisible();
    await page.getByRole("combobox", { name: "Search memories" }).fill("");
    await memoryCard.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Edit memory text").fill("The garden fence is forest green.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(notifications(page).getByText("Memory updated.")).toBeVisible();
    const editedCard = page
      .locator(".memory-card")
      .filter({ hasText: "The garden fence is forest green." });
    await editedCard.getByRole("button", { name: "History", exact: true }).click();
    await page
      .locator(".memory-history")
      .getByRole("button", { name: "Restore this version" })
      .click();
    await expect(notifications(page).getByText("Memory restored.")).toBeVisible();
    await memoryCard.getByRole("button", { name: "Move to Deleted", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Move to Deleted", exact: true })
      .click();
    await expect(notifications(page).getByText("Memory moved to Deleted.")).toBeVisible();
    await page.getByRole("radio", { name: "Deleted", exact: true }).click();
    await memoryCard.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(notifications(page).getByText("Memory restored.")).toBeVisible();
    await page.getByRole("radio", { name: "Active", exact: true }).click();
    await expect(memoryCard).toBeVisible();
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
    await expect(page).toHaveURL(/\/notes$/);
    const noteCard = page.locator(".note-card").filter({ hasText: "Fence paint" });
    await expect(noteCard).toBeVisible();
    await noteCard.click();
    await page.getByLabel("Note title", { exact: true }).fill("Garden fence paint");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(notifications(page).getByText("Note saved.")).toBeVisible();
    await page.getByRole("button", { name: "Close editor" }).click();
    const renamedCard = page.locator(".note-card").filter({ hasText: "Garden fence paint" });
    await expect(renamedCard).toBeVisible();
    await page.getByRole("combobox", { name: "Search notes" }).fill("fence");
    await expect(renamedCard).toBeVisible();
    await renamedCard.click();
    await page.getByRole("button", { name: "Delete note" }).click();
    await slideToConfirm(page, "Slide to delete permanently");
    await expect(notifications(page).getByText("Note deleted.")).toBeVisible();
    await expect(page.locator(".note-card").filter({ hasText: "Garden fence paint" })).toHaveCount(
      0,
    );
    await expectNoHorizontalOverflow(page);
  });

  test("runs incognito without saving history or memory traces", async ({ page }) => {
    const state = createMockApiState({ replyText: "Replied without saved sources." });
    await installMockApi(page, state);

    await page.goto("/");
    await openChatTools(page);
    const toggle = page.getByRole("button", { name: "Incognito chat" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".privacy-badge")).toContainText("Incognito");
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
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".privacy-badge")).toContainText("Private");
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
        thinkingLevel: null,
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
        thinkingLevel: null,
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
});

test("app shell loads offline after the service worker is ready", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Refrisson").first()).toBeVisible();
  await expect(page.getByText("You are offline")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await context.setOffline(false);
});
