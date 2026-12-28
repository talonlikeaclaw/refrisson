import { expect, test } from "@playwright/test";
import { createMockApiState, installMockApi } from "./mockApi";

test.describe("workspace surface", () => {
  test.use({ serviceWorkers: "block" });

  test("shows files, preview, snapshots, and activity without overflow", async ({ page }) => {
    const state = createMockApiState({
      workspaceEntries: [
        {
          path: "notes",
          kind: "directory",
          size: 0,
          updatedAt: "2026-12-27T12:00:00.000Z",
          digest: null,
        },
        {
          path: "notes/hello.txt",
          kind: "file",
          size: 12,
          updatedAt: "2026-12-27T12:00:00.000Z",
          digest: "abcdef1234567890",
        },
      ],
      workspaceFiles: { "notes/hello.txt": "hello world!" },
      workspaceSnapshots: [
        {
          id: "snapshot-1",
          reason: "Before overwrite",
          createdAt: "2026-12-27T12:05:00.000Z",
          files: 1,
          bytes: 12,
        },
      ],
      workspaceActivities: [
        {
          id: "activity-1",
          conversationId: "conversation-1",
          kind: "workspace_change",
          action: "workspace.create",
          status: "complete",
          summary: "Created notes/hello.txt",
          metadata: { path: "notes/hello.txt" },
          createdAt: "2026-12-27T12:00:00.000Z",
          updatedAt: "2026-12-27T12:00:00.000Z",
        },
      ],
    });
    await installMockApi(page, state);

    await page.goto("/workspace");
    await expect(page.getByRole("heading", { level: 2, name: "Workspace" })).toBeVisible();
    await expect(page.getByText("100.0 MiB").or(page.getByText("100 MiB"))).toBeVisible();
    await expect(page.getByRole("button", { name: /notes\/hello\.txt/ })).toBeVisible();
    await expect(page.getByText("Before overwrite")).toBeVisible();
    await expect(page.getByText("Created notes/hello.txt")).toBeVisible();

    await expect(
      page.getByRole("button", { name: "Delete snapshot Before overwrite" }),
    ).toBeVisible();
    await page.getByRole("button", { name: /notes\/hello\.txt/ }).click();
    await expect(page.locator(".workspace-reader__content")).toHaveText("hello world!");

    await page.getByLabel("Snapshot label").fill("manual baseline");
    await page.getByRole("button", { name: "Create snapshot" }).click();
    await expect(
      page.locator(".workspace-snapshots").getByText("manual baseline", { exact: true }),
    ).toBeVisible();
    await expect(
      page.locator(".workspace-activity").getByText("Snapshot created: manual baseline"),
    ).toBeVisible();

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
});
