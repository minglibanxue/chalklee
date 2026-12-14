import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { OutlineItem } from "../viewers/types";

type Row = { top: number; height: number; items: OutlineItem[] };
const GAP = 4;
const OVERSCAN = 160;

// Headings occupy a line of their own. Reserve more than one tile for
// printed labels such as 例12, keeping the same order as the short outline.
export function outlineRows(items: readonly OutlineItem[], width: number) {
  const rows: Row[] = [];
  let used = 0, bottom = 0;
  for (const item of items) {
    const question = item.kind === "question";
    const previous = rows.at(-1);
    const wasQuestion = previous?.items[0].kind === "question";
    const labelWidth = Array.from(item.number ?? "–").reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 13 : 8), 12);
    const tile = Math.max(28, labelWidth);
    if (question && previous && wasQuestion && used + GAP + tile <= width) {
      previous.items.push(item);
      used += GAP + tile;
      continue;
    }
    const top = bottom + (previous ? GAP : 0) + (!question && wasQuestion ? 8 : 0);
    const height = question ? 28 : item.level === 1 ? 26 : 22;
    rows.push({ top, height, items: [item] });
    bottom = top + height;
    used = tile;
  }
  return { rows, height: bottom };
}

export function OutlineRows({ items, initialId, children }: {
  items: OutlineItem[];
  initialId?: string;
  children(item: OutlineItem): ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 246, height: 720 });
  const { rows, height } = useMemo(() => outlineRows(items, size.width), [items, size.width]);
  const [top, setTop] = useState(0);
  const opened = useRef(false);

  useLayoutEffect(() => {
    const content = root.current!, nav = content.closest("nav")!;
    const resize = () => {
      const width = content.clientWidth, height = nav.clientHeight;
      if (width && height) setSize(prev => prev.width === width && prev.height === height ? prev : { width, height });
    };
    const read = () => setTop(nav.scrollTop || 0);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(content);
    observer?.observe(nav);
    resize();
    nav.addEventListener("scroll", read, { passive: true });
    return () => { observer?.disconnect(); nav.removeEventListener("scroll", read); };
  }, []);
  useLayoutEffect(() => {
    const content = root.current!, nav = content.closest("nav")!;
    // Centre the current part once on opening. Subsequent movement within
    // the card belongs to the reader, even when the paper scrolls underneath.
    if (!opened.current && initialId) {
      const row = rows.find(row => row.items.some(item => item.id === initialId));
      if (row) nav.scrollTop = Math.max(0, row.top - ((nav.clientHeight || size.height) - row.height) / 2);
    }
    opened.current = true;
    setTop(nav.scrollTop || 0);
  }, [rows, initialId, size.height]);

  let low = 0, high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rows[mid].top + rows[mid].height < top - OVERSCAN) low = mid + 1;
    else high = mid;
  }
  const visible = [];
  for (let i = low; i < rows.length && rows[i].top < top + size.height + OVERSCAN; i++) {
    const row = rows[i];
    visible.push(<div className="outline-row" key={row.items[0].id} style={{ top: row.top, height: row.height }}>
      {row.items.map(children)}
    </div>);
  }
  return <div ref={root} className="outline-rows" style={{ height }}>{visible}</div>;
}
