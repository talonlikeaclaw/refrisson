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

/**
 * Scroll position placing the streaming answer end marker `bottomInset`
 * pixels above the thread viewport's bottom edge. `markerOffset` is
 * markerBottom - viewportBottom in viewport coordinates (positive when the
 * marker is below the visible area).
 */
export function scrollTopForEndMarker(input: {
  scrollTop: number;
  markerOffset: number;
  scrollHeight: number;
  clientHeight: number;
  bottomInset?: number;
}): number {
  const max = Math.max(0, input.scrollHeight - input.clientHeight);
  return Math.min(
    max,
    Math.max(0, input.scrollTop + input.markerOffset + (input.bottomInset ?? 8)),
  );
}

/**
 * Follow state while streaming on installed mobile, where the marker sits
 * at the end of the answer text rather than the end of the thread. Scrolling
 * up always disengages; scrolling down rejoins only within the near-bottom
 * threshold of the marker and disengages once well past it into attachments.
 */
export function nextEndMarkerFollowState(input: {
  following: boolean;
  previousScrollTop: number;
  scrollTop: number;
  markerOffset: number;
  layoutShift?: boolean;
}): boolean {
  if (input.layoutShift) return input.following;
  if (input.scrollTop < input.previousScrollTop) return false;
  if (input.scrollTop > input.previousScrollTop) {
    return input.markerOffset >= 0 && input.markerOffset <= THREAD_BOTTOM_THRESHOLD;
  }
  return input.following;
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
