import type { RefObject } from "react";
import { useEffect } from "react";

const KEYBOARD_OPEN_INSET = 140;
const KEYBOARD_CLOSE_INSET = 110;
const NON_TEXT_INPUT_TYPES: Record<string, true> = {
  button: true,
  checkbox: true,
  color: true,
  file: true,
  hidden: true,
  image: true,
  radio: true,
  range: true,
  reset: true,
  submit: true,
};

function isTextEntryTarget(target: Element | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && NON_TEXT_INPUT_TYPES[target.type] !== true;
}

/**
 * Owns installed-app mobile geometry. Two keyboard paths:
 * - layout-resizing browsers already shrink innerHeight: only mark the
 *   keyboard active (dock hides) and apply any residual visual inset.
 * - visual-only browsers keep layout height: shrink the fixed frame to
 *   the visual viewport with the existing 140/110px hysteresis.
 */
export function useAppViewport(
  frameRef: RefObject<HTMLDivElement | null>,
  standalone: boolean,
): void {
  useEffect(() => {
    const frame = frameRef.current;
    const clear = () => {
      if (!frame) {
        document.documentElement.style.removeProperty("--keyboard-inset");
        return;
      }
      frame.style.removeProperty("--app-visible-height");
      frame.style.removeProperty("--app-visible-top");
      frame.removeAttribute("data-keyboard-active");
      if (document.documentElement.style.getPropertyValue("--keyboard-inset") !== "") {
        document.documentElement.style.removeProperty("--keyboard-inset");
      }
    };
    const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
    const coarse =
      typeof window !== "undefined" &&
      (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0);
    if (!standalone || !coarse || !viewport) {
      clear();
      return undefined;
    }
    let frameRequest: number | null = null;
    let focusTimer: number | null = null;
    let keyboardActive = false;
    let layoutKeyboardActive = false;
    let baselineInnerHeight = window.innerHeight;

    const applyViewport = () => {
      frameRequest = null;
      const current = window.visualViewport;
      if (!current || !frame || Math.abs(current.scale - 1) > 0.01 || current.height <= 0) {
        keyboardActive = false;
        layoutKeyboardActive = false;
        clear();
        return;
      }
      const focused = isTextEntryTarget(document.activeElement);
      if (!focused) {
        baselineInnerHeight = window.innerHeight;
      }
      const layoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
      const layoutShrink = Math.max(0, baselineInnerHeight - window.innerHeight);
      if (focused && layoutShrink >= KEYBOARD_OPEN_INSET) {
        layoutKeyboardActive = true;
      } else if (layoutShrink <= KEYBOARD_CLOSE_INSET) {
        layoutKeyboardActive = false;
      }
      if (layoutKeyboardActive && focused) {
        keyboardActive = true;
        frame.style.removeProperty("--app-visible-height");
        frame.style.removeProperty("--app-visible-top");
        frame.dataset.keyboardActive = "true";
        const visualBottom = current.offsetTop + current.height;
        const residual = Math.max(0, Math.round(layoutHeight - visualBottom));
        if (residual > 0) {
          document.documentElement.style.setProperty("--keyboard-inset", `${residual}px`);
        } else {
          document.documentElement.style.removeProperty("--keyboard-inset");
        }
        return;
      }

      const inset = Math.max(0, layoutHeight - Math.round(current.height));
      if (!keyboardActive) {
        if (!focused || inset < KEYBOARD_OPEN_INSET) {
          clear();
          return;
        }
        keyboardActive = true;
      }
      if (inset <= KEYBOARD_CLOSE_INSET) {
        keyboardActive = false;
        clear();
        return;
      }
      const visibleHeight = Math.round(current.height);
      const visibleTop = Math.max(0, Math.round(current.offsetTop));
      frame.style.setProperty("--app-visible-height", `${visibleHeight}px`);
      frame.style.setProperty("--app-visible-top", `${visibleTop}px`);
      frame.dataset.keyboardActive = "true";
      const visualBottom = current.offsetTop + current.height;
      const keyboardInset = Math.max(0, Math.round(layoutHeight - visualBottom));
      document.documentElement.style.setProperty("--keyboard-inset", `${keyboardInset}px`);
    };
    const schedule = () => {
      if (frameRequest !== null) return;
      frameRequest = window.requestAnimationFrame(applyViewport);
    };
    const handleFocusChange = () => {
      schedule();
      window.requestAnimationFrame(() => schedule());
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        focusTimer = null;
        schedule();
      }, 350);
    };
    let orientationTimer: number | null = null;
    const handleOrientation = () => {
      // Rotation changes the layout height itself; re-measure the baseline
      // instead of misreading the new height as a keyboard.
      if (orientationTimer !== null) window.clearTimeout(orientationTimer);
      orientationTimer = window.setTimeout(() => {
        orientationTimer = null;
        baselineInnerHeight = window.innerHeight;
        layoutKeyboardActive = false;
        schedule();
      }, 60);
    };
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", handleOrientation);
    window.addEventListener("pageshow", schedule);
    window.addEventListener("focusin", handleFocusChange, true);
    window.addEventListener("focusout", handleFocusChange, true);
    schedule();
    return () => {
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", handleOrientation);
      window.removeEventListener("pageshow", schedule);
      window.removeEventListener("focusin", handleFocusChange, true);
      window.removeEventListener("focusout", handleFocusChange, true);
      if (frameRequest !== null) window.cancelAnimationFrame(frameRequest);
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      if (orientationTimer !== null) window.clearTimeout(orientationTimer);
      clear();
    };
  }, [frameRef, standalone]);
}
