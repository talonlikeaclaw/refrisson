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
            <li>Refrisson stores recovery codes as hashes. You see the full codes once.</li>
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
              When you chat, Refrisson sends your prompt, recent history, and permitted saved
              context to your provider. That provider's privacy terms apply.
            </li>
            <li>
              Web search sends queries to your search provider. The model gets excerpts from fetched
              pages. The model uses them to write a cited answer.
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
            Incognito chats stay in server memory for a short time. Refrisson does not save them as
            conversation rows. Prompts and replies still go to your model provider. The provider
            needs them to write a reply. Incognito chats do not read or write memories, notes, or
            history. Reloading or leaving starts a fresh incognito chat.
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
              The session cookie is HttpOnly and SameSite=Lax. It is Secure over HTTPS. Local
              browser storage holds interface preferences. Examples: theme, text size, solid
              surfaces, sidebar and composer state, memory review state, and install-hint dismissal.
              It also holds favorite models, chat drafts, and the last conversation pointer. The
              pointer expires after 15 minutes.
            </li>
            <li>
              Chat drafts can contain text you typed. Drafts stay on this device. Refrisson does not
              sync them to the server. Explicit sign-out clears them. Favorite models stay on this
              device only.
            </li>
            <li>
              The service worker caches the app shell only. It does not cache API responses, auth
              data, or provider credentials.
            </li>
            <li>
              Explicit sign-out clears local app data and cache storage. In Settings, you can review
              sessions and activity, export data, forget memories, delete notes, and delete your
              account.
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
