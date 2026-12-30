import type { PendingProposalKind } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { useAppRefreshSignal } from "./appRefresh";
import { ApiError } from "./conversationApi";
import { getPendingProposalCounts } from "./proposalsApi";

export function usePendingProposalCount(kind: PendingProposalKind): number {
  const refreshSignal = useAppRefreshSignal("proposals");
  const [count, setCount] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal reloads pending proposal count.
  useEffect(() => {
    const controller = new AbortController();
    getPendingProposalCounts(controller.signal)
      .then((counts) => {
        if (!controller.signal.aborted)
          setCount(kind === "memory" ? counts.memoryCount : counts.noteCount);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setCount(0);
      });
    return () => controller.abort();
  }, [refreshSignal, kind]);

  return count;
}
