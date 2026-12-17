import "./lib/zodCsp";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/work-sans";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { applyStoredPreferences } from "./lib/preferences";
import "./styles/tokens.css";
import "./styles/global.css";
import "./styles/app.css";

applyStoredPreferences();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
