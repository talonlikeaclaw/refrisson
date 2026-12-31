import { useState } from "react";
import { promptInstall, useInstallPromptState } from "../lib/installPrompt";
import { isIosDevice, isStandaloneDisplay, shouldShowInstallHint } from "../lib/pwa";
import { CloseIcon } from "./Icons";
import { LiquidCard } from "./LiquidControls";

const DISMISS_KEY = "refrisson.installHintDismissed";

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function InstallHint() {
  const [dismissed, setDismissed] = useState(readDismissed);
  const installPrompt = useInstallPromptState();
  const ios = isIosDevice(navigator.userAgent, navigator.maxTouchPoints);

  const show = shouldShowInstallHint({
    userAgent: navigator.userAgent,
    standalone: isStandaloneDisplay(),
    dismissed,
    maxTouchPoints: navigator.maxTouchPoints,
    installPromptAvailable: installPrompt.available,
    installed: installPrompt.installed,
  });

  if (!show) {
    return null;
  }

  function handleDismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Keep the in-memory dismissal if storage is unavailable.
    }
  }

  return (
    <LiquidCard
      aria-label="Install Refrisson"
      blur={12}
      className="install-hint"
      material="tinted"
      role="complementary"
    >
      <div className="install-hint__head">
        <h2>Install Refrisson</h2>
        <button type="button" className="icon-button icon-button--light" onClick={handleDismiss}>
          <CloseIcon />
          <span className="sr-only">Dismiss install hint</span>
        </button>
      </div>
      <p>
        {ios
          ? "Add Refrisson to your Home Screen. The app opens offline, but saved items and replies require a connection."
          : "Add Refrisson to your device. The app opens offline, but saved items and replies require a connection."}
      </p>
      {ios ? (
        <ol>
          <li>Tap Share.</li>
          <li>Tap Add to Home Screen.</li>
          <li>Keep Open as Web App on.</li>
          <li>Tap Add.</li>
        </ol>
      ) : (
        <div className="install-hint__actions">
          <button
            type="button"
            className="button button--primary"
            onClick={() => void promptInstall()}
          >
            Install app
          </button>
        </div>
      )}
    </LiquidCard>
  );
}
