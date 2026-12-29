/**
 * Tracks whether the user is driving the UI with a pointer (touch/mouse) or the keyboard.
 * Keeps focus rings off after taps and pointer-initiated dialog focus restores, while preserving
 * them for keyboard navigation.
 */
export function initInputModality(): void {
  const root = document.documentElement;
  const markPointer = () => {
    root.dataset.inputModality = "pointer";
  };
  const markKeyboard = () => {
    root.dataset.inputModality = "keyboard";
  };
  window.addEventListener("pointerdown", markPointer, { capture: true, passive: true });
  window.addEventListener("touchstart", markPointer, { capture: true, passive: true });
  window.addEventListener("keydown", markKeyboard, { capture: true });
}
