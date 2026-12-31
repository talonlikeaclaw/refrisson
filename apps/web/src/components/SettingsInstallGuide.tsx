import { promptInstall, useInstallPromptState } from "../lib/installPrompt";
import { isIosDevice, isStandaloneDisplay } from "../lib/pwa";
import { InstallIcon } from "./Icons";
export function SettingsInstallGuide() {
  const standalone = isStandaloneDisplay();
  const ios = isIosDevice(navigator.userAgent, navigator.maxTouchPoints);
  const installPrompt = useInstallPromptState();
  return (
    <section className="panel" id="install-guide" aria-labelledby="install-title">
      <div className="panel__head">
        <span className="panel__icon" aria-hidden="true">
          <InstallIcon />
        </span>
        <h3 id="install-title">Install guide</h3>
      </div>
      {standalone ? (
        <p>
          Refrisson is open as an installed app. Install steps below still help on another device.
        </p>
      ) : (
        <p>
          Install Refrisson from a browser tab over HTTPS. The install hint stays hidden inside the
          installed app.
        </p>
      )}
      {!standalone && installPrompt.available ? (
        <div className="panel__actions">
          <button
            type="button"
            className="button button--primary"
            onClick={() => void promptInstall()}
          >
            Install app
          </button>
        </div>
      ) : null}
      <ol className="install-steps">
        {ios ? (
          <>
            <li>Open Refrisson in a browser tab over HTTPS.</li>
            <li>Tap Share, then Add to Home Screen.</li>
            <li>Keep Open as Web App on, then tap Add.</li>
          </>
        ) : (
          <>
            <li>Open Refrisson in a browser tab over HTTPS.</li>
            <li>On Android, open the browser menu and choose Install app or Add to Home screen.</li>
            <li>On desktop, choose Install from the address bar or browser menu.</li>
          </>
        )}
      </ol>
      <p className="form-hint">
        Installed apps run as a standalone app, keep the offline app shell, remember the standalone
        controls, and add shortcuts for New chat, Notes, and Memory. The app opens offline, but
        saved items and replies require a connection.
      </p>
    </section>
  );
}
