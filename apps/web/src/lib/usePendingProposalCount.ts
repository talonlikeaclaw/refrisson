import type { PendingProposalKind } from "@refrisson/shared";
import { useEffect, useState } from "react";
import { useAppRefreshSignal } from "./appRefresh";
import { ApiError } from "./apiClient";
import { getPendingProposalCounts } from "./proposalsApi";
import { redirectIfUnauthorized } from "./requestValidation";

export type PendingProposalCount =
  | { state: "loading" }
  | { state: "ready"; count: number }
  | { state: "unavailable" };

export function usePendingProposalCount(kind: PendingProposalKind): PendingProposalCount {
  const refreshSignal = useAppRefreshSignal("proposals");
  const [result, setResult] = useState<PendingProposalCount>({ state: "loading" });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal reloads pending proposal count.
  useEffect(() => {
    const controller = new AbortController();
    getPendingProposalCounts(controller.signal)
      .then((counts) => {
        if (!controller.signal.aborted)
          setResult({
            state: "ready",
            count: kind === "memory" ? counts.memoryCount : counts.noteCount,
          });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          redirectIfUnauthorized(cause);
          return;
        }
        setResult({ state: "unavailable" });
      });
    return () => controller.abort();
  }, [refreshSignal, kind]);

  return result;
}
