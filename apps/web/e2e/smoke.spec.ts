import { expect, test } from "@playwright/test";
import {
  addMockConversation,
  createMockApiState,
  installMockApi,
  type MockMessage,
} from "./mockApi";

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

  test("serves the built app with a strict CSP and no violations", async ({ page }) => {
    const state = createMockApiState({ signedIn: false });
    await installMockApi(page, state);
    await page.addInitScript(() => {
      const target = window as unknown as { __cspViolations?: string[] };
      target.__cspViolations = [];
      window.addEventListener("securitypolicyviolation", (event) => {
        target.__cspViolations?.push(`${event.effectiveDirective}: ${event.blockedURI}`);
      });
    });

    const response = await page.goto("/sign-in");
    expect(response?.headers()["content-security-policy"]).toContain("script-src 'self'");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const violations = () =>
      page.evaluate(
        () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
      );
    await expect.poll(violations).toEqual([]);

    await page.getByRole("button", { name: "Use a recovery code" }).click();
    await page.getByLabel("Email").fill("person@example.test");
    await page.getByLabel("Recovery code").fill("TEST-CODE");
    await page.getByRole("button", { name: "Sign in with recovery code" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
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

    await page.getByRole("button", { name: "Copy code" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __copied?: string }).__copied),
    ).toContain("const answer = 42;");

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const editBox = page.getByRole("textbox", { name: "Edit message" });
    await editBox.fill("Plan my week");
    await page.getByRole("button", { name: "Save and send" }).click();
    await expect(page.getByText("Edited reply")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("const answer = 42;")).toHaveCount(0);

    await page.getByRole("button", { name: "Regenerate" }).click();
    await expect(page.getByText("Regenerated reply")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Edited reply")).toHaveCount(0);
  });

  test("saves a reply to memory and links back to its source message", async ({ page }) => {
    const state = createMockApiState({ replyText: "The fence paint is sage green." });
    await installMockApi(page, state);

    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("What paint for the fence?");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("The fence paint is sage green.")).toBeVisible({
      timeout: 10_000,
    });

    await page.getByRole("button", { name: "Remember this" }).click();
    const proposal = page.getByRole("textbox", { name: "Memory proposal" });
    await expect(proposal).toHaveValue("The fence paint is sage green.");
    await proposal.fill("The garden fence paint is sage green.");
    await page.getByRole("button", { name: "Save memory" }).click();
    await expect(page.getByText("Saved to memory.")).toBeVisible();

    await page.getByRole("link", { name: "Open memory" }).click();
    await expect(page).toHaveURL(/\/memory$/);
    await expect(page.getByText("The garden fence paint is sage green.")).toBeVisible();
    await expect(page.getByText("active")).toBeVisible();

    await page.getByRole("link", { name: "Open source message" }).click();
    await expect(page).toHaveURL(/conversation=conversation-1/);
    await expect(page).toHaveURL(/message=assistant-/);
    await expect(page.locator(".message-row--assistant.is-target")).toBeVisible();
  });

  test("shows cited sources with ribbon provenance and one active trace", async ({ page }) => {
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
      ],
    });
    await installMockApi(page, state);

    await page.goto("/");
    const searchToggle = page.getByRole("button", { name: "Web search" });
    await expect(searchToggle).toHaveAttribute("aria-pressed", "false");
    await searchToggle.click();
    await expect(searchToggle).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Can I paint the fence?");
    await page.getByRole("button", { name: "Send message" }).click();

    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible();
    await expect(shelf.locator(".ribbon")).toHaveCount(2);
    const webRow = shelf.locator(".source-row--web");
    const memoryRow = shelf.locator(".source-row--memory");
    await expect(webRow).toHaveClass(/is-active/);
    await expect(webRow.getByText("Dry until late afternoon with light cloud.")).toBeVisible();

    const memoryBead = page.getByRole("button", { name: /Open source 1:/ });
    await memoryBead.click();
    await expect(memoryRow).toHaveClass(/is-active/);
    await expect(webRow).not.toHaveClass(/is-active/);
    await expect(memoryBead).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".ribbon--memory.is-active")).toHaveCount(1);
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
    const toggle = page.getByRole("button", { name: "Web search" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Will it rain on Saturday?");
    await page.getByRole("button", { name: "Send message" }).click();

    const shelf = page.getByRole("region", { name: "Sources used in this answer" });
    await expect(shelf).toBeVisible({ timeout: 10_000 });
    await expect(shelf.locator(".source-row--web")).toContainText("Example Weather — Saturday");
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
    const toggle = page.getByRole("button", { name: "Web search" });
    await toggle.click();
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Will it rain on Saturday?");
    await page.getByRole("button", { name: "Send message" }).click();

    await expect(page.getByRole("alert")).toContainText("Search provider request failed");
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
    await expect(dialog.getByText("Kitchen plans")).toBeVisible();
    await expect(dialog.getByText("Garden notes")).toBeVisible();

    await dialog.getByRole("searchbox", { name: "Search conversations" }).fill("garden");
    await expect(dialog.getByText("Garden notes")).toBeVisible();
    await expect(dialog.getByText("Kitchen plans")).toHaveCount(0);
    await dialog.getByRole("searchbox", { name: "Search conversations" }).fill("");
    await expect(dialog.getByText("Kitchen plans")).toBeVisible();

    await dialog.getByRole("button", { name: "Actions for Garden notes" }).click();
    await dialog.getByRole("button", { name: "Rename" }).click();
    await dialog.getByRole("textbox", { name: "Conversation title" }).fill("Garden plan");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByText("Garden plan")).toBeVisible();

    await dialog.getByRole("button", { name: "Pin", exact: true }).click();
    await expect(dialog.getByText(/Pinned/)).toBeVisible();

    await dialog.getByRole("button", { name: "Archive", exact: true }).click();
    await expect(dialog.getByText("Garden plan")).toHaveCount(0);

    await dialog.getByRole("button", { name: "Archived", exact: true }).click();
    await expect(dialog.getByText("Garden plan")).toBeVisible();
    await dialog.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(dialog.getByText("Garden plan")).toHaveCount(0);

    await dialog.getByRole("button", { name: "Active", exact: true }).click();
    await expect(dialog.getByText("Garden plan")).toBeVisible();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog.getByText("Garden plan")).toHaveCount(0);
  });

  test("signs out from settings and clears local data", async ({ page }) => {
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/settings");
    await expect(page.getByText("person@example.test")).toBeVisible();
    await page.evaluate(() => window.localStorage.setItem("refrisson.test", "1"));
    await page.getByRole("button", { name: "Sign out" }).click();

    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(await page.evaluate(() => window.localStorage.getItem("refrisson.test"))).toBeNull();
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
  await context.setOffline(false);
});
