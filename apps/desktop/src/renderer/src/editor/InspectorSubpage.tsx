import { forwardRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { useChalkLeeInspector, type ChalkLeeInspectorPage } from "./inspectorContext";

/**
 * The choices of one row of the properties, such as the document's heading looks, on a page of their own laid over the
 * row's page: the whole height of the pane for them, nothing below moving, and the row's page kept where it was
 * underneath. The bar on top, and Esc, go back to it.
 */
export const InspectorSubpage = forwardRef<HTMLDivElement, {
  page: ChalkLeeInspectorPage;
  title: string;
  /** Optional compact action on the right side of the subpage bar. */
  action?: ReactNode;
  /** A cover, contents, header or footer selected on the paper, not a row of the document's properties opened. */
  paperElement?: boolean;
  onBack(): void;
  children: ReactNode;
}>(function InspectorSubpage({ page, title, action, paperElement, onBack, children }, ref) {
  const host = useChalkLeeInspector().subpageHosts?.[page];
  if (!host) return null;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A field's Esc is its own; a menu open on the page has taken it already.
    if (event.key !== "Escape" || event.defaultPrevented || (event.target as HTMLElement).closest("input, textarea, [contenteditable='true']")) return;
    event.preventDefault();
    event.stopPropagation();
    onBack();
  };
  return createPortal(
    <div ref={ref} className="inspector-subpage" role="group" aria-label={title} data-paper-element={paperElement ? "" : undefined} onKeyDown={onKeyDown}>
      <div className="inspector-subpage-bar">
        <button type="button" className="inspector-subpage-back" aria-label={`返回，${title}`} onClick={onBack}>
          <ChevronLeft size={16} aria-hidden="true" /><span>{title}</span>
        </button>
        {action ?? null}
      </div>
      <SidebarOverlayScrollArea className="inspector-subpage-scroll">
        <div className="chalklee-question-settings chalklee-question-settings-panel">{children}</div>
      </SidebarOverlayScrollArea>
    </div>,
    host
  );
});

/**
 * Arriving at a subpage the teacher opened: it slides in over the row's page, and keyboard focus goes to its way back.
 * Not when it only shows again, for the next question.
 */
export function arriveAtSubpage(subpage: HTMLElement | null) {
  if (!subpage) return;
  if (typeof subpage.animate === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    subpage.animate([{ opacity: 0, transform: "translateX(16px)" }, { opacity: 1, transform: "none" }], { duration: 250, easing: "ease-out" });
  }
  subpage.querySelector<HTMLElement>(".inspector-subpage-back")?.focus({ preventScroll: true });
}
