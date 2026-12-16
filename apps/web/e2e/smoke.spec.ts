import { expect, test } from "@playwright/test";

test("chat preview streams a demo reply and exposes sources", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Kitchen & garden" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sources" })).toBeVisible();

  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Will it rain on Saturday?");
  await page.getByRole("button", { name: "Send message" }).click();

  await expect(page.getByText(/Demo reply for/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
});

test("settings switch appearance and client routes survive reload", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Dark" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});

test("app shell loads offline after the service worker is ready", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Refrisson")).toBeVisible();
  await expect(page.getByText("You are offline")).toBeVisible();
  await context.setOffline(false);
});
