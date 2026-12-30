const hasPopover = (element: HTMLElement) =>
  typeof element.showPopover === "function" && typeof element.hidePopover === "function";

/** The components already handle focus, placement and dismissal. Without the
 * Popover API use their fixed positioning and avoid the unsupported selector. */
export function showManualPopover(element: HTMLElement) {
  if (!hasPopover(element)) element.setAttribute("data-popover-open", "");
  else if (!element.matches(":popover-open")) {
    element.popover = "manual";
    element.showPopover();
  }
}

export function hideManualPopover(element: HTMLElement) {
  if (!hasPopover(element)) element.removeAttribute("data-popover-open");
  else if (element.matches(":popover-open")) element.hidePopover();
}
