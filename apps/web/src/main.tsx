import "./lib/zodCsp";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/work-sans";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { initInstallPrompt } from "./lib/installPrompt";
import { applyStoredPreferences, watchSystemTheme } from "./lib/preferences";
import "./styles/tokens.css";
import "./styles/global.css";
import "./styles/liquid-glass.css";
import "./styles/app.css";
import "./styles/liquid-glass-theme.css";

applyStoredPreferences();
watchSystemTheme();
initInstallPrompt();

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
