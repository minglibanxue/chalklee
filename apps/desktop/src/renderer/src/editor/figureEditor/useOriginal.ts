import { useEffect, useMemo, useRef, useState } from "react";
import type { FigureAlignment, FigurePixels } from "../../../../shared/redraw/figureDifference";
import type { FigureComparison, FigurePlacement } from "../../../../shared/redraw/figureFindings";
import type { Box } from "./geometry";
import type { OriginalAnswer, OriginalTask } from "./original.worker";
import { pageOf, type Sheet } from "./sheet";

/** How large the original is when its lines are looked for, in pixels along its longer side. */
const LONGER = 1100;
/** How large the original's letters are at least, as a share of its longer side. */
const LEAST_LETTER = 0.02;
/** A picture that takes longer than this, in ms, to be looked through shows as first laid. */
const LATE = 700;

export interface Original {
  /** Where the whole picture lies on the drawing. */
  box: Box | null;
  /** What it has and the drawing does not; it lags behind while the drawing changes. */
  comparison: FigureComparison | null;
}

/** Lays the original under the drawing once, and compares the two again after every change. */
export function useOriginal(sheet: Sheet | null, ratio: number, align: () => Promise<FigureAlignment | null>, pixels: (longer: number) => Promise<FigurePixels>): Original {
  const [placed, setPlaced] = useState<{ placement: FigurePlacement; pixels: FigurePixels; letter: number } | null>(null);
  // It shows once it lies exactly, and stays there while the drawing changes.
  const [box, setBox] = useState<Box | null>(null), exact = useRef(false);
  const [comparison, setComparison] = useState<{ tikz: string; result: FigureComparison | null } | null>(null);
  const worker = useRef<Worker | null>(null), asked = useRef(0), first = useRef(sheet);
  first.current ??= sheet;
  const ready = sheet !== null;

  useEffect(() => {
    const start = first.current;
    if (!ready || !start) return;
    let stale = false;
    void Promise.all([align().catch(() => null), pixels(LONGER)]).then(([way, read]) => {
      if (stale) return;
      const { x, y, scaleX, scaleY } = way ?? { x: 0, y: 0, scaleX: 1, scaleY: 1 }, { x0, y0, x1, y1 } = pageOf(start.frame, ratio), wide = x1 - x0, high = y1 - y0;
      const placement = { x: x0 + x * wide, y: y0 + y * high, across: scaleX * wide / read.width, down: scaleY * high / read.height };
      if (typeof Worker === "undefined") setBox(boxOf(placement, read));
      setPlaced({ placement, pixels: read, letter: Math.max(LEAST_LETTER * Math.max(read.width, read.height), start.text / placement.across) });
    }).catch(() => { /* Without the original the drawing can still be changed. */ });
    return () => { stale = true; };
  }, [ready]);

  useEffect(() => {
    if (!placed || typeof Worker === "undefined") return;
    const started = new Worker(new URL("./original.worker.ts", import.meta.url), { type: "module" });
    worker.current = started;
    exact.current = false;
    const late = setTimeout(() => setBox(now => now ?? boxOf(placed.placement, placed.pixels)), LATE);
    return () => { clearTimeout(late); worker.current = null; started.terminate(); };
  }, [placed]);

  const sent = useRef<Worker | null>(null);
  useEffect(() => {
    const active = worker.current;
    if (!active || !placed || !sheet) return;
    const id = ++asked.current, task: OriginalTask = {
      id, placement: placed.placement, letter: placed.letter, ...(sent.current === active ? {} : { pixels: placed.pixels }),
      parts: sheet.parts.map(({ key, kind, dashed, width, outlines }) => ({ key, label: kind === "label", dashed: kind === "label" || !width ? null : dashed, outlines }))
    };
    sent.current = active;
    active.onmessage = ({ data }: MessageEvent<OriginalAnswer>) => {
      if (!exact.current) { exact.current = true; setBox(boxOf(data.placement, placed.pixels)); }
      if (data.id === asked.current) setComparison({ tikz: sheet.tikz, result: data.comparison });
    };
    active.onerror = () => setBox(now => now ?? boxOf(placed.placement, placed.pixels));
    active.postMessage(task);
  }, [placed, sheet]);

  // What was found belongs to the drawing it was found on.
  const current = comparison?.tikz === sheet?.tikz ? comparison!.result : null;
  return useMemo(() => ({ box, comparison: current }), [box, current]);
}
const boxOf = ({ x, y, across, down }: FigurePlacement, { width, height }: FigurePixels): Box => ({ x0: x, y0: y, x1: x + width * across, y1: y + height * down });
