import "./lib/zodCsp";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/work-sans";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initInputModality } from "./lib/inputModality";
import { initInstallPrompt } from "./lib/installPrompt";
import { applyStoredPreferences, clearLegacyChatStorage, watchSystemTheme } from "./lib/preferences";
import { isStandaloneDisplay } from "./lib/pwa";
import { initServiceWorker } from "./lib/serviceWorker";
import "./styles/tokens.css";
import "./styles/global.css";
import "./styles/liquid-glass.css";
import "./styles/app.css";
import "./styles/liquid-glass-theme.css";
import "./styles/chat.css";
import "./styles/library.css";
import "./styles/settings.css";

if (isStandaloneDisplay()) {
  document.documentElement.dataset.standalone = "true";
}

applyStoredPreferences();
clearLegacyChatStorage();
watchSystemTheme();
initInstallPrompt();
initServiceWorker();
initInputModality();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
