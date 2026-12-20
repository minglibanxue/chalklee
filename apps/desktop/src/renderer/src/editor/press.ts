/** Set down to scroll as often as to tap, unlike a mouse. */
export const isFinger = (event: { pointerType?: string }) => event.pointerType === "touch" || event.pointerType === "pen";

/**
 * Hears presses under `target`: a mouse's as it goes down, a finger's once it turns out to be a tap, when the browser
 * sends the mouse events for it. A finger that goes on to scroll presses nothing.
 */
export function onPress(target: Window | Document | HTMLElement, press: (event: MouseEvent) => void) {
  let finger = false;
  const down = (event: Event) => {
    finger = isFinger(event as PointerEvent);
    if (!finger) press(event as PointerEvent);
  };
  const tap = (event: Event) => {
    if (!finger) return;
    finger = false;
    press(event as MouseEvent);
  };
  target.addEventListener("pointerdown", down, true);
  target.addEventListener("mousedown", tap, true);
  return () => {
    target.removeEventListener("pointerdown", down, true);
    target.removeEventListener("mousedown", tap, true);
  };
}
