import type { ReactNode } from "react";
import { useRef } from "react";
import { useAppViewport } from "../lib/useAppViewport";
import { isStandaloneDisplay } from "../lib/pwa";
import { useOnlineStatus } from "../lib/online";
import { LiquidCard } from "./LiquidControls";
import { SunlitCarafe } from "./SunlitCarafe";

interface AuthLayoutProps {
  title: string;
  intro?: string;
  children: ReactNode;
}

export function AuthLayout({ title, intro, children }: AuthLayoutProps) {
  const online = useOnlineStatus();
  const frameRef = useRef<HTMLDivElement>(null);
  useAppViewport(frameRef, isStandaloneDisplay());

  return (
    <div className="auth-screen" ref={frameRef}>
      <a className="skip-link" href="#auth-main">
        Skip to content
      </a>
      {!online ? (
        <div className="offline-banner" role="status">
          Offline. Setup and sign-in need a connection.
        </div>
      ) : null}
      <SunlitCarafe className="auth-carafe" />
      <main className="auth-main" id="auth-main">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">
            R
          </span>
          <span className="brand-name">Refrisson</span>
        </div>
        <LiquidCard
          aria-labelledby="auth-title"
          blur={14}
          className="auth-card"
          material="tinted"
          role="region"
        >
          <h1 id="auth-title">{title}</h1>
          {intro ? <p className="auth-intro">{intro}</p> : null}
          {children}
        </LiquidCard>
      </main>
    </div>
  );
}
