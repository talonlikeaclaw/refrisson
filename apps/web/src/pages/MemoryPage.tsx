import { Link } from "react-router-dom";

export function MemoryPage() {
  return (
    <div className="page-scroll">
      <div className="page-column">
        <p className="page-intro">Notes the assistant can use. Edit or delete anything.</p>

        <section className="panel" aria-labelledby="memory-preview-title">
          <span className="panel-label">Memory preview</span>
          <h2 id="memory-preview-title">Memory manager arrives with M1</h2>
          <p>
            The chat preview shows one demo memory, &ldquo;Fence paint — sage green&rdquo;, with a
            source link and review date. Search, review queue, conflicts, and forget actions connect
            in the M1 and M2 slices.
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
