import { Link } from "react-router-dom";

export function NotesPage() {
  return (
    <div className="page-scroll">
      <div className="page-column">
        <p className="page-intro">Markdown notes the assistant can search and cite.</p>

        <section className="panel" aria-labelledby="notes-preview-title">
          <span className="panel-label">Notes preview</span>
          <h2 id="notes-preview-title">Notes connect after the chat slice</h2>
          <p>
            The editor, tags, URL capture, and &ldquo;Save to notes&rdquo; actions land with the M2
            slice. The app shell, routes, and offline cache are ready for them now.
          </p>
          <div>
            <Link className="button button--primary" to="/">
              Open the demo chat
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
