import { Link } from "react-router-dom";
import { NotesIcon } from "../components/Icons";

export function NotesPage() {
  return (
    <div className="page-scroll">
      <div className="page-column page-column--narrow">
        <section className="panel empty-feature" aria-labelledby="notes-preview-title">
          <span className="empty-feature__icon" aria-hidden="true">
            <NotesIcon />
          </span>
          <h2 id="notes-preview-title">Notes are not available yet</h2>
          <p>
            This screen will hold Markdown notes you can search and cite in chat. Chat and account
            settings work now.
          </p>
          <div className="empty-feature__action">
            <Link className="button button--primary" to="/">
              Open chat
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
