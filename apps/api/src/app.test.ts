import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe("API", () => {
  it("returns health without caching", async () => {
    const app = createApp({ version: "0.1.0", demoStreamDelayMs: 0 });
    const response = await app.request("/api/health");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok", service: "refrisson-api" });
  });

  it("returns version", async () => {
    const app = createApp({ version: "1.2.3", demoStreamDelayMs: 0 });
    const response = await app.request("/api/version");
    expect(await response.json()).toEqual({ name: "Refrisson", version: "1.2.3" });
    const renamed = createApp({
      version: "1.2.3",
      appName: "Home Assistant",
      demoStreamDelayMs: 0,
    });
    expect(await (await renamed.request("/api/version")).json()).toEqual({
      name: "Home Assistant",
      version: "1.2.3",
    });
  });

  it("rejects oversized request bodies", async () => {
    const app = createApp({ version: "0.1.0", demoStreamDelayMs: 0, enableDemo: true });
    const response = await app.request("/api/demo/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "a".repeat(600 * 1024) }),
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: "BODY_TOO_LARGE" });
  });

  it("disables the demo route by default", async () => {
    const app = createApp({ version: "0.1.0" });
    const response = await app.request("/api/demo/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    expect(response.status).toBe(404);
  });

  it("rejects an invalid demo request", async () => {
    const app = createApp({ version: "0.1.0", demoStreamDelayMs: 0, enableDemo: true });
    const response = await app.request("/api/demo/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "   " }),
    });
    expect(response.status).toBe(400);
  });

  it("streams demo events as SSE", async () => {
    const app = createApp({ version: "0.1.0", demoStreamDelayMs: 0, enableDemo: true });
    const response = await app.request("/api/demo/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Will it rain on Saturday?", search: true }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const text = await response.text();
    expect(text).toContain("event: message.delta");
    expect(text).toContain("event: citation");
    expect(text).toContain("event: memory.proposed");
    expect(text).toContain("event: done");
  });

  it("returns 404 for unknown API routes", async () => {
    const app = createApp({ version: "0.1.0" });
    const response = await app.request("/api/unknown");
    expect(response.status).toBe(404);
  });

  it("sends a strict content security policy", async () => {
    const app = createApp({ version: "0.1.0" });
    const response = await app.request("/api/health");
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("sha256-WP7qEDPMIxTkvrE6rPwrTgl5mDVytHOdUGrtSUVS6iA=");
    expect(csp).toContain("sha256-wrTJ3KbYm8BEspy5fhe/M37ufqzrYZ2e1kTyI3tdU4Y=");
    expect(csp).toContain("sha256-euAKswbOUeh99ZOTZfIYqZs9zY4twWC1GVKFnp69HQQ=");
    expect(csp).toContain("sha256-jL8rxGOsTBlMShYDQ8ZXN0vWqi/TSz7RJuo+yTUOwdU=");
    expect(csp).toContain("font-src 'self'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
  });

  it("serves built web files with cache headers and falls back to index.html", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "refrisson-web-"));
    tempDirs.push(dir);
    await mkdir(path.join(dir, "assets"));
    await mkdir(path.join(dir, "icons"));
    await writeFile(path.join(dir, "index.html"), "<!doctype html><title>Refrisson shell</title>");
    await writeFile(path.join(dir, "assets", "app.js"), "console.log('ok');\n".repeat(100));
    await writeFile(path.join(dir, "sw.js"), "self.addEventListener('fetch', () => {});");
    await writeFile(
      path.join(dir, "icons", "icon.svg"),
      "<svg xmlns='http://www.w3.org/2000/svg'/>",
    );

    const app = createApp({ version: "0.1.0", webRoot: dir });
    const asset = await app.request("/assets/app.js");
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await asset.text()).toContain("console.log");
    const compressed = await app.request("/assets/app.js", {
      headers: { "accept-encoding": "gzip" },
    });
    expect(compressed.status).toBe(200);
    expect(compressed.headers.get("content-encoding")).toBe("gzip");
    expect(compressed.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const icon = await app.request("/icons/icon.svg");
    expect(icon.headers.get("cache-control")).toBe("public, max-age=86400");
    const serviceWorker = await app.request("/sw.js");
    expect(serviceWorker.headers.get("cache-control")).toBe("no-cache");
    const fallback = await app.request("/settings");
    expect(fallback.status).toBe(200);
    expect(fallback.headers.get("cache-control")).toBe("no-cache");
    expect(await fallback.text()).toContain("Refrisson shell");
  });
});
