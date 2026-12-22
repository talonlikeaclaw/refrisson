import { useEffect, useState } from "react";

const APP_REFRESH_EVENT = "refrisson:refresh";

export function requestAppRefresh(): void {
  window.dispatchEvent(new Event(APP_REFRESH_EVENT));
}

export function useAppRefreshSignal(): number {
  const [signal, setSignal] = useState(0);

  useEffect(() => {
    const handleRefresh = () => setSignal((current) => current + 1);
    window.addEventListener(APP_REFRESH_EVENT, handleRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, handleRefresh);
  }, []);

  return signal;
}
