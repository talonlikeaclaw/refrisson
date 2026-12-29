import type { PendingProposalKind } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { useAppRefreshSignal } from "./appRefresh";
import { ApiError } from "./conversationApi";
import { listPendingProposals } from "./proposalsApi";

export function usePendingProposalCount(kind: PendingProposalKind): number {
  const refreshSignal = useAppRefreshSignal();
  const [count, setCount] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal reloads pending proposal count.
  useEffect(() => {
    const controller = new AbortController();
    listPendingProposals({ limit: 1, kind, signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setCount(response.count);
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
