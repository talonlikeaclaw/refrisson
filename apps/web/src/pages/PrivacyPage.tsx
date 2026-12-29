import { Link } from "react-router-dom";
import { BackIcon, LockIcon, SearchIcon, ShareIcon } from "../components/Icons";

export function PrivacyPage() {
  return (
    <div className="page-scroll">
      <div className="page-column">
        <div className="privacy-back">
          <Link className="button button--quiet button--compact" to="/settings">
            <BackIcon />
            <span>Back to settings</span>
          </Link>
        </div>
        <p className="page-intro">
          How Refrisson handles your account data, provider calls, and browser storage.
        </p>

        <section className="panel" aria-labelledby="privacy-data-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <LockIcon />
            </span>
            <h2 id="privacy-data-title">Data on this instance</h2>
          </div>
          <p>
            Refrisson stores account data on the instance you sign in to. Each account has its own
            private vault and database rows.
          </p>
          <ul className="install-steps">
            <li>
              Conversations, messages, citations, memories, notes, account settings, usage counts,
              and audit events stay on the server.
            </li>
            <li>
              Provider credentials are encrypted with the server master key. The browser receives
              only the last four characters and timestamps.
            </li>
            <li>Recovery codes are stored as hashes, and the full codes are shown once.</li>
            <li>Refrisson has no analytics or telemetry.</li>
          </ul>
        </section>

        <section className="panel" aria-labelledby="privacy-calls-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <SearchIcon />
            </span>
            <h2 id="privacy-calls-title">Provider and search calls</h2>
          </div>
          <ul className="install-steps">
            <li>
              Model replies send your prompt, recent conversation history, and permitted saved
              context to the provider configured for your account. Their privacy terms apply to that
              request.
            </li>
            <li>
              Web search sends queries to the configured search provider. Fetched page excerpts are
              returned to the model to write a cited answer.
            </li>
            <li>
              Provider keys stay on the server and are never included in prompts, responses, logs,
              or browser storage.
            </li>
          </ul>
        </section>

        <section className="panel" aria-labelledby="privacy-incognito-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <ShareIcon />
            </span>
            <h2 id="privacy-incognito-title">Incognito conversations</h2>
          </div>
          <p>
            Incognito chats stay in server memory temporarily and are not saved as conversation
            rows. Prompts and replies are still sent to the model provider configured for your
            account so the provider can write a reply. Incognito chats do not read or write memory,
            notes, or conversation history, and they expose no memory or note tools. Reloading or
            leaving acts like a fresh incognito chat.
          </p>
        </section>

        <section className="panel" aria-labelledby="privacy-browser-title">
          <div className="panel__head">
            <span className="panel__icon" aria-hidden="true">
              <LockIcon />
            </span>
            <h2 id="privacy-browser-title">Browser storage and controls</h2>
          </div>
          <ul className="install-steps">
            <li>
              The session cookie is HttpOnly, SameSite=Lax, and Secure over HTTPS. Local browser
              storage holds interface preferences such as theme, text size, solid surfaces, sidebar
              and composer state, memory review state, and install-hint dismissal. It also holds
              favorite models, chat drafts, and the last conversation pointer. The last conversation
              pointer expires after 15 minutes.
            </li>
            <li>
              Chat drafts can contain text you typed. Drafts stay on this device, are not synced to
              the server, and clear on explicit sign-out. Favorite models are stored on this device
              only.
            </li>
            <li>
              The service worker caches the app shell only. It does not cache API responses, auth
              data, or provider credentials.
            </li>
            <li>
              Explicit sign-out clears local app data and cache storage. Settings lets you review
              sessions and activity, export your data, forget memories, delete notes, and delete
              your account.
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
