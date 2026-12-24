import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { APP_MENU_OPEN_EVENT } from "../ui/appSelectBehavior";

const EDGE = 8;

/** A popover beside the button that opens it, over everything else and inside the window; its left or right side is that of the button. */
export function useSwatchPopover(side: "left" | "right" = "right") {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = popover.current, anchor = button.current;
    if (!open || !element || !anchor) return;
    element.popover = "manual";
    element.showPopover?.();
    const at = anchor.getBoundingClientRect(), size = element.getBoundingClientRect();
    const below = at.bottom + 6 + size.height <= window.innerHeight - EDGE;
    element.style.top = `${Math.max(EDGE, below ? at.bottom + 6 : at.top - 6 - size.height)}px`;
    element.style.left = `${Math.max(EDGE, Math.min(window.innerWidth - EDGE - size.width, side === "right" ? at.right - size.width : at.left))}px`;
    return () => { if (typeof element.hidePopover === "function" && element.matches(":popover-open")) element.hidePopover(); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!popover.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    window.addEventListener(APP_MENU_OPEN_EVENT, close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      window.removeEventListener(APP_MENU_OPEN_EVENT, close);
    };
  }, [open]);
  return { open, setOpen, button, popover };
}
