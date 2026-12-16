export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const navigatorWithStandalone = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    navigatorWithStandalone.standalone === true
  );
}

export function isIosDevice(userAgent: string): boolean {
  return /iPhone|iPad|iPod/i.test(userAgent);
}

export function shouldShowInstallHint(input: {
  userAgent: string;
  standalone: boolean;
  dismissed: boolean;
}): boolean {
  return !input.standalone && !input.dismissed && isIosDevice(input.userAgent);
}
