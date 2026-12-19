import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

type MovingParent = Element & { moveBefore?(node: Node, before: Node | null): void };

/**
 * A document's own element, hung in the side that shows it. Changing sides moves the element instead of mounting the
 * viewer again, so an editor keeps its unsaved edits, its undo history and where it was scrolled.
 */
export function PaneHost({ parent, children }: { parent: HTMLElement | null; children: ReactNode }) {
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.className = "document-pane-host";
    return element;
  });
  // The viewer measures itself as it mounts, so its element is in the page first.
  const [placed, setPlaced] = useState(false);
  useLayoutEffect(() => {
    if (!parent) return;
    setPlaced(true);
    if (host.parentElement === parent) return;
    const target = parent as MovingParent;
    if (host.isConnected && target.moveBefore) { target.moveBefore(host, null); return; }
    // An element taken out and put back loses how far its parts were scrolled.
    const scrolled = [...host.querySelectorAll("*")].filter(element => element.scrollTop || element.scrollLeft)
      .map(element => ({ element, top: element.scrollTop, left: element.scrollLeft }));
    parent.append(host);
    for (const { element, top, left } of scrolled) { element.scrollTop = top; element.scrollLeft = left; }
  }, [host, parent]);
  useLayoutEffect(() => () => host.remove(), [host]);
  return placed ? createPortal(children, host) : null;
}
