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
