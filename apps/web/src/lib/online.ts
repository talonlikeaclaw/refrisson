import { useEffect, useState } from "react";

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  return online;
}

export function waitForOnline(signal?: AbortSignal, timeoutMs = 30_000): Promise<boolean> {
  if (typeof navigator === "undefined" || navigator.onLine) return Promise.resolve(true);
  if (signal?.aborted) return Promise.resolve(false);
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const finish = (value: boolean) => {
    window.clearTimeout(timer);
    window.removeEventListener("online", handleOnline);
    signal?.removeEventListener("abort", handleAbort);
    resolve(value);
  };
  const handleOnline = () => finish(true);
  const handleAbort = () => finish(false);
  const timer = window.setTimeout(() => finish(false), timeoutMs);
  window.addEventListener("online", handleOnline);
  signal?.addEventListener("abort", handleAbort, { once: true });
  return promise;
}
