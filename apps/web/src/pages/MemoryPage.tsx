import { Link } from "react-router-dom";
import { MemoryIcon } from "../components/Icons";

export function MemoryPage() {
  return (
    <div className="page-scroll">
      <div className="page-column page-column--narrow">
        <section className="panel empty-feature" aria-labelledby="memory-preview-title">
          <span className="empty-feature__icon" aria-hidden="true">
            <MemoryIcon />
          </span>
          <h2 id="memory-preview-title">Memory is not available yet</h2>
          <p>
            This screen will list memories with their sources, review dates, and edit or forget
            actions. Chat and account settings work now.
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
