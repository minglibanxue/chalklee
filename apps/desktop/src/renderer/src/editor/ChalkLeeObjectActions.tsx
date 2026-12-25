import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useChalkLeePropertiesToggle } from "./inspectorContext";
import { appSelectMenuPosition } from "../ui/appSelectBehavior";

const MIN_MENU_WIDTH = 118;

function focusInitialAction(toolbar: HTMLElement) {
  const selected = toolbar.querySelector<HTMLButtonElement>('button[role="menuitemradio"][aria-checked="true"]:enabled');
  (selected ?? toolbar.querySelector<HTMLButtonElement>("button:enabled"))?.focus({ preventScroll: true });
}

/**
 * Opens the six-dot action menu in the top layer so page-gap clip paths, paper scaling,
 * and multi-column fragmentation never slice or split the menu.
 */
export function ChalkLeeObjectActions({ label, children, propertiesAction, onClose, anchorSelector = ".chalklee-question-grip", role = "toolbar" }: {
  label: string;
  role?: "toolbar" | "menu";
  children: ReactNode;
  propertiesAction?: (properties: ReturnType<typeof useChalkLeePropertiesToggle>) => ReactNode;
  onClose?(): void;
  anchorSelector?: string;
}) {
  const properties = useChalkLeePropertiesToggle();
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (!toolbar) return;
    const anchor = toolbar.parentElement?.querySelector<HTMLElement>(anchorSelector)
      ?? toolbar.parentElement?.querySelector<HTMLElement>(".chalklee-question-grip");
    const hasPopover = typeof toolbar.showPopover === "function";
    if (hasPopover) {
      toolbar.popover = "manual";
      if (!toolbar.matches(":popover-open")) toolbar.showPopover();
    }
    const position = () => {
      if (!anchor || !anchor.getClientRects().length) return;
      const anchorRect = anchor.getBoundingClientRect();
      const scroller = anchor.closest<HTMLElement>(".chalklee-editor-scroll");
      if (scroller) {
        const bounds = scroller.getBoundingClientRect();
        if (anchorRect.bottom <= bounds.top || anchorRect.top >= bounds.bottom) {
          onCloseRef.current?.();
          return;
        }
      }
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const maxWidth = Math.max(0, viewport.width - 16);
      toolbar.style.maxWidth = `${maxWidth}px`;
      const naturalWidth = Math.ceil(toolbar.getBoundingClientRect().width);
      const rect = appSelectMenuPosition(
        anchorRect,
        viewport,
        toolbar.scrollHeight,
        Math.max(MIN_MENU_WIDTH, naturalWidth),
        Math.max(360, viewport.height - 16)
      );
      toolbar.style.left = `${rect.left}px`;
      toolbar.style.top = `${rect.top}px`;
      toolbar.style.maxHeight = `${rect.maxHeight}px`;
    };
    position();
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && toolbar.contains(event.target)) return;
      position();
    };
    const paper = toolbar.closest(".chalklee-paper");
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(position) : null;
    resize?.observe(toolbar);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", onScroll, true);
    paper?.addEventListener("chalklee:viewport-change", position);
    const frame = window.requestAnimationFrame(() => {
      if (!toolbar.contains(document.activeElement)) focusInitialAction(toolbar);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      resize?.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", onScroll, true);
      paper?.removeEventListener("chalklee:viewport-change", position);
      if (hasPopover && toolbar.matches(":popover-open")) toolbar.hidePopover();
    };
  }, [anchorSelector]);

  // An item can go while the menu is open: selecting a question or box turns the properties to its page, and
  // 属性／样式 leave the menu. Focus would fall to the page, where Backspace and the arrow keys do nothing.
  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (!toolbar || (document.activeElement && document.activeElement !== document.body)) return;
    focusInitialAction(toolbar);
  });

  return <div ref={ref} className="chalklee-question-object-actions" role={role} aria-label={label}>{propertiesAction?.(properties)}{children}</div>;
}
