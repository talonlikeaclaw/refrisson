export async function clearClientCaches(): Promise<void> {
  try {
    window.localStorage.clear();
    window.sessionStorage.clear();
  } catch {
    // Storage can be unavailable in private mode.
  }

  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => !key.startsWith("workbox-precache")).map((key) => caches.delete(key)),
      );
    }
  } catch {
    // Cache Storage can be unavailable in a restricted context.
  }
}
