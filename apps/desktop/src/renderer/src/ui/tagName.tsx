import { memo, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { inlineMath } from "../../../shared/markdown/math";
import { renderChalkLeeMathMarkup } from "../editor/mathMarkup";
import { highlightText } from "./highlightText";

export const mayHaveTagMath = (text: string) => text.includes("$") || text.includes("\\(") || text.includes("\\[");

/** Leave ordinary names as text. Only the display changes, never the name used by the library. */
export function tagName(text: string, query = ""): ReactNode {
  if (!mayHaveTagMath(text)) return query ? highlightText(text, [query]) : text;
  return <FormulaTag text={text} query={query} />;
}

/** Match the original name before dividing it into text and formulas. */
export function TagNameContent({ text, query = "" }: { text: string; query?: string }) {
  const hits = query ? [...text.matchAll(new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"))]
    .map(match => ({ from: match.index, to: match.index + match[0].length })) : [];
  const parts: ReactNode[] = [];
  let marked: ReactNode[] = [];
  let at = 0, hit = 0;
  function flushMark() {
    if (!marked.length) return;
    parts.push(<mark key={`hit-${at}`}>{marked}</mark>);
    marked = [];
  }
  // Split text at match boundaries. A formula stays whole if any part of its source matches.
  function append(end: number, formula?: ReactElement) {
    while (at < end) {
      while (hit < hits.length && hits[hit].to <= at) hit++;
      const match = hits[hit];
      const selected = match && (formula ? match.from < end : match.from <= at);
      const stop = formula || !match ? end : Math.min(end, selected ? match.to : match.from);
      if (!selected) flushMark();
      (selected ? marked : parts).push(formula ?? text.slice(at, stop));
      at = stop;
    }
  }
  for (const { from, to, latex } of inlineMath(text)) {
    let markup: string;
    try { markup = renderChalkLeeMathMarkup(latex, "inline-math"); }
    catch { continue; }
    if (!markup || markup.includes("ML__error")) continue;
    append(from);
    append(to, <span key={from} className="tag-formula" role="math" aria-label={latex} dangerouslySetInnerHTML={{ __html: markup }} />);
  }
  append(text.length);
  flushMark();
  return <>{parts}</>;
}

// Native text-overflow can paint the ellipsis on top of positioned math glyphs.
// Observe only mounted labels, including width changes as their math fonts load.
let tagSizes: ResizeObserver | undefined;

function updateClipping(entries: ResizeObserverEntry[]) {
  const lines = new Set(entries.map(entry => entry.target.closest(".tag-math-line")));
  const changes = new Map<Element, boolean>();
  for (const line of lines) {
    const content = line?.querySelector(".tag-math-content");
    if (line && content) changes.set(line, content.getBoundingClientRect().width > line.getBoundingClientRect().width);
  }
  for (const [line, clipped] of changes) line.toggleAttribute("data-clipped", clipped);
}

const FormulaTag = memo(function FormulaTag({ text, query }: { text: string; query: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = tagSizes ??= new ResizeObserver(updateClipping);
    const line = ref.current!;
    const content = line.querySelector(".tag-math-content")!;
    observer.observe(line);
    observer.observe(content);
    return () => { observer.unobserve(line); observer.unobserve(content); };
  }, []);
  return <span className="tag-math-line" ref={ref}>
    <span><span className="tag-math-content"><TagNameContent text={text} query={query} /></span></span>
  </span>;
});
