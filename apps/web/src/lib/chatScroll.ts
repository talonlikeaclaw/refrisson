export interface ThreadScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export const THREAD_BOTTOM_THRESHOLD = 120;

export function distanceFromBottom(metrics: ThreadScrollMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight);
}

export function scrollTopForBottom(metrics: ThreadScrollMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.clientHeight);
}

export function isNearThreadBottom(
  metrics: ThreadScrollMetrics,
  threshold = THREAD_BOTTOM_THRESHOLD,
): boolean {
  return distanceFromBottom(metrics) < threshold;
}

export function nextThreadFollowState(input: {
  following: boolean;
  previousScrollTop: number;
  scrollTop: number;
  nearBottom: boolean;
}): boolean {
  if (input.following && input.scrollTop >= input.previousScrollTop) return true;
  return input.nearBottom;
}

export function scrollElementInThread(
  container: HTMLElement,
  target: Element | null | undefined,
  block: "start" | "center",
  behavior: ScrollBehavior = "smooth",
): boolean {
  if (!(target instanceof HTMLElement) || !container.contains(target)) return false;
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const scrollMarginTop =
    block === "start" ? Number.parseFloat(window.getComputedStyle(target).scrollMarginTop) || 0 : 0;
  const delta =
    block === "center"
      ? targetRect.top - containerRect.top - (container.clientHeight - targetRect.height) / 2
      : targetRect.top - containerRect.top - scrollMarginTop;
  container.scrollTo({
    top: Math.max(0, container.scrollTop + delta),
    behavior,
  });
  return true;
}
