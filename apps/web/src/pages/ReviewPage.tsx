import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AlertIcon } from "../components/Icons";
import { Panel, PanelHeading } from "../components/Panel";
import { ApiError } from "../lib/apiClient";
import { useAppRefreshSignal } from "../lib/appRefresh";
import { getMemoryReviews } from "../lib/memoryApi";
import { listNoteInbox, listNoteReviews } from "../lib/notesApi";
import { getPendingProposalCounts } from "../lib/proposalsApi";
import { redirectIfUnauthorized } from "../lib/requestValidation";

type Resource<T> =
  { status: "loading" } | { status: "ready"; value: T } | { status: "unavailable" };

function useReviewResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  reloadKey: number,
): Resource<T> {
  const [resource, setResource] = useState<Resource<T>>({ status: "loading" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: load is stable per resource; reloadKey retries it.
  useEffect(() => {
    const controller = new AbortController();
    setResource({ status: "loading" });
    load(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setResource({ status: "ready", value });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(cause);
          return;
        }
        setResource({ status: "unavailable" });
      });
    return () => controller.abort();
  }, [reloadKey]);
  return resource;
}

interface ReviewRowProps {
  title: string;
  description: string;
  to: string;
  count: number | null;
  loading: boolean;
  unavailable: boolean;
  onRetry: () => void;
}

function ReviewRow({
  title,
  description,
  to,
  count,
  loading,
  unavailable,
  onRetry,
}: ReviewRowProps) {
  return (
    <li className="review-row">
      <Link className="review-row__link" to={to} state={{ returnTo: "/review" }}>
        <span className="review-row__body">
          <span className="review-row__title">{title}</span>
          <span className="review-row__desc">{description}</span>
        </span>
        <span className="review-row__count">
          {loading ? "Loading…" : unavailable ? "" : `${count} waiting`}
        </span>
        <span className="review-row__chevron" aria-hidden="true">
          ›
        </span>
      </Link>
      {!loading && unavailable ? (
        <p className="review-row__error">
          Count unavailable{" "}
          <button type="button" className="button button--quiet button--compact" onClick={onRetry}>
            Try again
          </button>
        </p>
      ) : null}
    </li>
  );
}

export function ReviewPage() {
  const refreshSignal = useAppRefreshSignal("proposals");
  const [reloadKeys, setReloadKeys] = useState({
    proposals: 0,
    inbox: 0,
    memoryReviews: 0,
    noteReviews: 0,
  });
  const firstRefreshRef = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal retries every resource.
  useEffect(() => {
    if (firstRefreshRef.current) {
      firstRefreshRef.current = false;
      return;
    }
    setReloadKeys((current) => ({
      proposals: current.proposals + 1,
      inbox: current.inbox + 1,
      memoryReviews: current.memoryReviews + 1,
      noteReviews: current.noteReviews + 1,
    }));
  }, [refreshSignal]);

  const retry = useCallback((key: keyof typeof reloadKeys) => {
    setReloadKeys((current) => ({ ...current, [key]: current[key] + 1 }));
  }, []);

  const proposals = useReviewResource(
    (signal) => getPendingProposalCounts(signal),
    reloadKeys.proposals,
  );
  const inbox = useReviewResource((signal) => listNoteInbox(signal), reloadKeys.inbox);
  const memoryReviews = useReviewResource(
    (signal) => getMemoryReviews(signal),
    reloadKeys.memoryReviews,
  );
  const noteReviews = useReviewResource(
    (signal) => listNoteReviews(signal),
    reloadKeys.noteReviews,
  );

  return (
    <div className="page-scroll">
      <div className="page-column">
        <p className="page-intro">
          Everything waiting for your review, grouped by where you will act on it. Counts open the
          full list; nothing is changed here.
        </p>

        <Panel className="memory-review" aria-labelledby="review-proposals-title">
          <PanelHeading id="review-proposals-title" icon={<AlertIcon />}>
            Assistant proposals
          </PanelHeading>
          <ul className="memory-review-list">
            <ReviewRow
              description="Accept or dismiss what the assistant wants to remember."
              title="Memory proposals"
              to="/proposals?kind=memory"
              count={proposals.status === "ready" ? proposals.value.memoryCount : null}
              loading={proposals.status === "loading"}
              unavailable={proposals.status === "unavailable"}
              onRetry={() => retry("proposals")}
            />
            <ReviewRow
              description="Accept or dismiss suggested note changes."
              title="Note proposals"
              to="/proposals?kind=note"
              count={proposals.status === "ready" ? proposals.value.noteCount : null}
              loading={proposals.status === "loading"}
              unavailable={proposals.status === "unavailable"}
              onRetry={() => retry("proposals")}
            />
          </ul>
        </Panel>

        <Panel className="memory-review" aria-labelledby="review-captures-title">
          <PanelHeading id="review-captures-title" icon={<AlertIcon />}>
            Captures
          </PanelHeading>
          <ul className="memory-review-list">
            <ReviewRow
              description="Pages you captured that are not notes yet."
              title="Captures to review"
              to="/notes?view=inbox"
              count={inbox.status === "ready" ? inbox.value.items.length : null}
              loading={inbox.status === "loading"}
              unavailable={inbox.status === "unavailable"}
              onRetry={() => retry("inbox")}
            />
          </ul>
        </Panel>

        <Panel className="memory-review" aria-labelledby="review-maintenance-title">
          <PanelHeading id="review-maintenance-title" icon={<AlertIcon />}>
            Record maintenance
          </PanelHeading>
          <ul className="memory-review-list">
            <ReviewRow
              description="Memories whose review date has passed."
              title="Memories due for review"
              to="/memory#memory-review-due"
              count={memoryReviews.status === "ready" ? memoryReviews.value.counts.stale : null}
              loading={memoryReviews.status === "loading"}
              unavailable={memoryReviews.status === "unavailable"}
              onRetry={() => retry("memoryReviews")}
            />
            <ReviewRow
              description="Memories that contradict each other or are saved twice."
              title="Memory conflicts and duplicates"
              to="/memory#memory-review-conflicts"
              count={
                memoryReviews.status === "ready"
                  ? memoryReviews.value.counts.duplicate + memoryReviews.value.counts.conflict
                  : null
              }
              loading={memoryReviews.status === "loading"}
              unavailable={memoryReviews.status === "unavailable"}
              onRetry={() => retry("memoryReviews")}
            />
            <ReviewRow
              description="Notes that are due for a review."
              title="Notes to review"
              to="/notes#note-review-title"
              count={noteReviews.status === "ready" ? noteReviews.value.counts.total : null}
              loading={noteReviews.status === "loading"}
              unavailable={noteReviews.status === "unavailable"}
              onRetry={() => retry("noteReviews")}
            />
          </ul>
        </Panel>
      </div>
    </div>
  );
}
