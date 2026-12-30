import { useEffect, useState } from "react";

const APP_REFRESH_EVENT = "refrisson:refresh";

export type AppRefreshScope = "proposals" | "notes" | "memory" | "providers";

export function requestAppRefresh(): void {
  window.dispatchEvent(new Event(APP_REFRESH_EVENT));
}

export function requestScopedRefresh(scope: AppRefreshScope): void {
  window.dispatchEvent(new CustomEvent(APP_REFRESH_EVENT, { detail: { scope } }));
}

export function useAppRefreshSignal(scope?: AppRefreshScope): number {
  const [signal, setSignal] = useState(0);

  useEffect(() => {
    const handleRefresh = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: AppRefreshScope }>).detail;
      const eventScope = detail?.scope;
      if (!eventScope || eventScope === scope) setSignal((current) => current + 1);
    };
    window.addEventListener(APP_REFRESH_EVENT, handleRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, handleRefresh);
  }, [scope]);

  return signal;
}
