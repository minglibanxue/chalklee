import { memo, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { tagName } from "../ui/tagName";

/** One observer per tree, including the compact tag picker. Keep measured heights when dropping distant math. */
export function createTagObserver() {
  const callbacks = new Map<Element, (height: number | null) => void>();
  let observer: IntersectionObserver | undefined;
  return (element: HTMLElement, update: (height: number | null) => void) => {
    if (typeof IntersectionObserver === "undefined") return;
    observer ??= new IntersectionObserver((entries, current) => {
      const root = current.root;
      const updateRows = () => {
        for (const entry of entries) callbacks.get(entry.target)?.(entry.isIntersecting ? null : entry.boundingClientRect.height);
      };
      // A jump to the end can reveal several tall formulas at once. Keep the last row in view.
      if (root instanceof HTMLElement && root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 1) {
        flushSync(updateRows);
        root.scrollTop = root.scrollHeight;
      } else updateRows();
    }, { root: element.closest(".question-tag-tree-scroll"), rootMargin: "320px 0px" });
    callbacks.set(element, update);
    observer.observe(element);
    return () => {
      callbacks.delete(element);
      observer?.unobserve(element);
      if (!callbacks.size) {
        observer?.disconnect();
        observer = undefined;
      }
    };
  };
}

export const TreeFormulaName = memo(function TreeFormulaName({ text, query, initiallyNear, observe }: {
  text: string; query: string; initiallyNear: boolean; observe: ReturnType<typeof createTagObserver>;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [height, setHeight] = useState<number | null>(initiallyNear || typeof IntersectionObserver === "undefined" ? null : 0);
  useLayoutEffect(() => observe(ref.current!, setHeight), [observe]);
  return <span ref={ref} data-overflow-tooltip={text} style={height ? { height } : undefined}>
    {height === null ? tagName(text, query) : "\u00a0"}
  </span>;
});
