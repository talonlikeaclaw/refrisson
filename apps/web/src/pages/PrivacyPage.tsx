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
            Incognito chats stay in server memory and are not saved as conversation rows. They do
            not read or write memory, notes, or conversation history, and they expose no memory or
            note tools. Reloading or leaving acts like a fresh incognito chat.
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
              The session cookie is HttpOnly, SameSite=Lax, and Secure over HTTPS. The browser
              stores only local interface preferences such as theme, text size, sidebar state, and
              install-hint dismissal.
            </li>
            <li>
              The service worker caches the app shell only. It does not cache API responses, auth
              data, or provider credentials.
            </li>
            <li>
              Signing out clears local app data and cache storage. Settings lets you review sessions
              and activity, export your data, forget memories, delete notes, and delete your
              account.
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
