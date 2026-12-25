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

export function isIosDevice(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

export function shouldShowInstallHint(input: {
  userAgent: string;
  standalone: boolean;
  dismissed: boolean;
  maxTouchPoints?: number;
  installPromptAvailable?: boolean;
  installed?: boolean;
}): boolean {
  return (
    !input.standalone &&
    !input.dismissed &&
    !input.installed &&
    (isIosDevice(input.userAgent, input.maxTouchPoints ?? 0) ||
      input.installPromptAvailable === true)
  );
}
