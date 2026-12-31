import { expect, type Page, test } from "@playwright/test";
import { createMockApiState, installMockApi } from "./mockApi";

const IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CHROME_ANDROID_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

async function dispatchInstallPrompt(page: Page): Promise<void> {
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: "accepted"; platform: string }>;
    };
    event.prompt = () => {
      (window as Window & { __installPromptCalled?: boolean }).__installPromptCalled = true;
      return Promise.resolve();
    };
    event.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });
    window.dispatchEvent(event);
  });
}

test.describe("PWA install onboarding and shortcuts", () => {
  test.use({ serviceWorkers: "block" });

  test("manifest shortcuts open their routes", async ({ page }) => {
    await installMockApi(page, createMockApiState());
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();

    const shortcuts = await page.evaluate(async () => {
      const response = await fetch("/manifest.webmanifest");
      if (!response.ok) throw new Error(`manifest returned ${response.status}`);
      const manifest = (await response.json()) as {
        shortcuts?: Array<{
          name: string;
          url: string;
          icons?: Array<{ src: string; sizes?: string; type?: string }>;
        }>;
      };
      return manifest.shortcuts ?? [];
    });

    expect(shortcuts.map(({ name, url }) => ({ name, url }))).toEqual([
      { name: "New chat", url: "/?new=1" },
      { name: "Notes", url: "/notes" },
      { name: "Memory", url: "/memory" },
    ]);
    for (const shortcut of shortcuts) {
      expect(shortcut.icons).toEqual([
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      ]);
    }

    await page.goto(shortcuts[0]?.url ?? "/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await page.goto(shortcuts[1]?.url ?? "/notes");
    await expect(page.locator(".page-title")).toHaveText("Notes");
    await page.goto(shortcuts[2]?.url ?? "/memory");
    await expect(page.locator(".page-title")).toHaveText("Memory");
  });

  test("inserts a newline on Enter in the installed composer and sends from the button", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    });
    const state = createMockApiState({
      credentials: [
        {
          id: "credential-pwa",
          provider: "opencode-go",
          lastFour: "1234",
          algorithm: "aes-256-gcm",
          keyVersion: 1,
          createdAt: "2026-12-16T10:00:00.000Z",
          lastUsedAt: null,
        },
      ],
      replyText: "Reply sent from the button.",
    });
    await installMockApi(page, state);
    await page.goto("/");
    const input = page.getByRole("textbox", { name: "Message", exact: true });
    await input.fill("First line");
    await input.press("Enter");
    await expect(input).toHaveValue("First line\n");
    await expect(page.locator(".user-bubble")).toHaveCount(0);
    await input.type("Second line");
    await expect(input).toHaveValue("First line\nSecond line");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.locator(".user-bubble")).toContainText("Second line");
    await expect(input).toHaveValue("");
  });

  test("shows the iOS install hint, persists dismissal, and hides after appinstalled", async ({
    page,
  }) => {
    await page.addInitScript((userAgent) => {
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        get: () => userAgent,
      });
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        get: () => 5,
      });
    }, IPHONE_USER_AGENT);
    await installMockApi(page, createMockApiState());
    await page.goto("/");

    const hint = page.getByRole("complementary", { name: "Install Refrisson" });
    await expect(hint).toBeVisible();
    await expect(
      hint.getByText("Add Refrisson to your Home Screen. The app opens offline, but saved items and replies require a connection."),
    ).toBeVisible();
    await expect(hint.getByText("Tap Share.")).toBeVisible();
    await expect(hint.getByText("Tap Add to Home Screen.")).toBeVisible();
    await hint.getByRole("button", { name: "Dismiss install hint" }).click();
    await expect(hint).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("refrisson.installHintDismissed"))).toBe(
      "1",
    );

    await page.reload();
    await expect(hint).toHaveCount(0);

    await page.evaluate(() => localStorage.removeItem("refrisson.installHintDismissed"));
    await page.reload();
    await expect(hint).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(hint).toHaveCount(0);
  });

  test("hides the install hint in standalone mode", async ({ page }) => {
    await page.addInitScript((userAgent) => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        get: () => userAgent,
      });
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        get: () => 5,
      });
    }, IPHONE_USER_AGENT);
    await installMockApi(page, createMockApiState());
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Install Refrisson" })).toHaveCount(0);

    await dispatchInstallPrompt(page);
    await expect(page.getByRole("complementary", { name: "Install Refrisson" })).toHaveCount(0);
  });

  test("opens the browser install prompt from Chat and Settings", async ({ page }) => {
    await page.addInitScript((userAgent) => {
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        get: () => userAgent,
      });
    }, CHROME_ANDROID_USER_AGENT);
    await installMockApi(page, createMockApiState());
    await page.goto("/");
    const hint = page.getByRole("complementary", { name: "Install Refrisson" });
    await expect(hint).toHaveCount(0);

    await dispatchInstallPrompt(page);
    await expect(hint).toBeVisible();
    await expect(
      hint.getByText("Add Refrisson to your device. The app opens offline, but saved items and replies require a connection."),
    ).toBeVisible();
    await hint.getByRole("button", { name: "Install app" }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as Window & { __installPromptCalled?: boolean }).__installPromptCalled,
        ),
      )
      .toBe(true);
    await expect(hint).toHaveCount(0);

    await page.goto("/settings");
    const installPanel = page.locator('section[aria-labelledby="install-title"]');
    await expect(installPanel.getByRole("heading", { name: "Install guide" })).toBeVisible();
    await expect(
      installPanel.getByText(
        "Install Refrisson from a browser tab over HTTPS. The install hint stays hidden inside the installed app.",
      ),
    ).toBeVisible();
    await expect(
      installPanel.getByText(
        "Installed apps run as a standalone app, keep the offline app shell, remember the standalone controls, and add shortcuts for New chat, Notes, and Memory.",
      ),
    ).toBeVisible();
    await expect(installPanel.getByRole("button", { name: "Install app" })).toHaveCount(0);

    await page.evaluate(() => {
      (window as Window & { __installPromptCalled?: boolean }).__installPromptCalled = false;
    });
    await dispatchInstallPrompt(page);
    await expect(installPanel.getByRole("button", { name: "Install app" })).toBeVisible();
    await installPanel.getByRole("button", { name: "Install app" }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as Window & { __installPromptCalled?: boolean }).__installPromptCalled,
        ),
      )
      .toBe(true);
    await expect(installPanel.getByRole("button", { name: "Install app" })).toHaveCount(0);
  });
  test("returns to the Notes list with installed Back", async ({ page }) => {
    await page.addInitScript((userAgent) => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        get: () => userAgent,
      });
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        get: () => 5,
      });
    }, IPHONE_USER_AGENT);
    const state = createMockApiState({
      notes: [
        {
          id: "note-garden-plan",
          title: "Garden plan",
          body: "Water the herbs and paint the fence sage green.",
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
    });
    await installMockApi(page, state);
    const isPhone = (page.viewportSize()?.width ?? 1280) < 900;
    const chatNavLink = isPhone
      ? page.locator(".bottom-dock").getByRole("link", { name: "Chat" })
      : page.locator(".side-rail").getByRole("link", { name: "Chat" });
    const notesNavLink = isPhone
      ? page.locator(".bottom-dock").getByRole("link", { name: "Notes" })
      : page.locator(".side-rail").getByRole("link", { name: "Notes" });
    const headerBack = page
      .getByLabel("App controls")
      .getByRole("button", { name: "Back", exact: true });
    const gardenPlanCard = page.locator(".note-card").filter({ hasText: "Garden plan" });
    const editorTitle = page.getByLabel("Note title", { exact: true });

    await page.goto("/notes");
    await expect(page.locator(".page-title")).toHaveText("Notes");
    await expect(gardenPlanCard).toBeVisible();
    await gardenPlanCard.click();
    await expect(editorTitle).toHaveValue("Garden plan");
    await expect(headerBack).toBeVisible();
    await headerBack.click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.locator(".note-editor-pane")).toHaveCount(0);
    await expect(gardenPlanCard).toBeVisible();

    await chatNavLink.click();
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await notesNavLink.click();
    await expect(page).toHaveURL(/\/notes$/);
    await gardenPlanCard.click();
    await expect(editorTitle).toHaveValue("Garden plan");
    await headerBack.click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.locator(".note-editor-pane")).toHaveCount(0);
    await expect(gardenPlanCard).toBeVisible();
    await headerBack.click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
  });

  test("Modernization: launch and Back preserve intent", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        get: () => 5,
      });
      localStorage.setItem(
        "refrisson.lastConversation.v2.user-1",
        JSON.stringify({ id: "conversation-1", savedAt: Date.now() }),
      );
    });
    const state = createMockApiState();
    await installMockApi(page, state);

    await page.goto("/?new=1");
    await expect(page.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
    await expect(page).toHaveURL(/new=1/);

    await page.goto("/");
    await expect(page).toHaveURL(/conversation=conversation-1/, { timeout: 10_000 });

    await page.goto("/notes");
    await expect(page.locator(".page-title")).toHaveText("Notes");
    const headerBack = page
      .getByLabel("App controls")
      .getByRole("button", { name: "Back", exact: true });
    await expect(headerBack).toBeVisible();
    await headerBack.click();
    await expect(page).toHaveURL(/\/(?:\?conversation=conversation-1)?$/, { timeout: 10_000 });

    state.signedIn = false;
    await page.goto("/notes");
    await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fnotes/, { timeout: 10_000 });
    const returnTo = new URL(page.url()).searchParams.get("returnTo");
    expect(returnTo).toBe("/notes");
    state.signedIn = true;
    await page.goto(returnTo ?? "/");
    await expect(page.locator(".page-title")).toHaveText("Notes");

    await page.goto("/sign-in?returnTo=https%3A%2F%2Fevil.example%2Fnotes");
    await expect(page).toHaveURL(/\/(?!sign-in)/, { timeout: 10_000 });
  });
});
