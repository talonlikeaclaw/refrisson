import "./lib/zodCsp";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/work-sans";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { initInputModality } from "./lib/inputModality";
import { initInstallPrompt } from "./lib/installPrompt";
import { applyStoredPreferences, watchSystemTheme } from "./lib/preferences";
import { isStandaloneDisplay } from "./lib/pwa";
import "./styles/tokens.css";
import "./styles/global.css";
import "./styles/liquid-glass.css";
import "./styles/app.css";
import "./styles/liquid-glass-theme.css";

if (isStandaloneDisplay()) {
  document.documentElement.dataset.standalone = "true";
}

applyStoredPreferences();
watchSystemTheme();
initInstallPrompt();
initInputModality();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <BrowserRouter useTransitions={false}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
