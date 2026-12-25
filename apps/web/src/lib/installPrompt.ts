import { useSyncExternalStore } from "react";

export interface InstallPromptState {
  available: boolean;
  installed: boolean;
}

interface BeforeInstallPromptEvent extends Event {
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt: () => Promise<void>;
}

const EMPTY_STATE: InstallPromptState = { available: false, installed: false };
let state = EMPTY_STATE;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function publish(next: InstallPromptState): void {
  state = next;
  for (const listener of listeners) listener();
}

export function initInstallPrompt(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    publish({ available: true, installed: false });
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    publish({ available: false, installed: true });
  });
}

function subscribeInstallPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getInstallPromptState(): InstallPromptState {
  return state;
}

export function useInstallPromptState(): InstallPromptState {
  return useSyncExternalStore(subscribeInstallPrompt, getInstallPromptState, getInstallPromptState);
}

export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const event = deferredPrompt;
  if (!event) return "unavailable";
  try {
    await event.prompt();
    const choice = await event.userChoice;
    return choice.outcome;
  } catch {
    return "unavailable";
  } finally {
    deferredPrompt = null;
    publish({ available: false, installed: state.installed });
  }
}
