import { useSyncExternalStore } from "react";

let registration: ServiceWorkerRegistration | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function trackRegistration(next: ServiceWorkerRegistration): void {
  registration = next;
  notify();
  next.addEventListener("updatefound", () => {
    const installing = next.installing;
    installing?.addEventListener("statechange", () => {
      if (installing.state === "installed") notify();
    });
    notify();
  });
}

export function initServiceWorker(): void {
  if (initialized) return;
  initialized = true;
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker
    .register("/sw.js", { scope: "/" })
    .then(trackRegistration)
    .catch(() => {
      // A failed registration must not block the app.
    });
}

export function checkForAppUpdate(): void {
  if (!registration) return;
  void registration.update().catch(() => {
    // Offline or transient failures must not block refresh.
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getWaitingSnapshot(): boolean {
  return Boolean(registration?.waiting && navigator.serviceWorker.controller);
}

/** True only when an updated worker is waiting behind a controlling one. */
export function useWaitingForUpdate(): boolean {
  return useSyncExternalStore(subscribe, getWaitingSnapshot, () => false);
}
