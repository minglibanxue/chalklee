import type { ChalkLeeImageRedraw } from "@chalklee/format";
import { FIGURE_EARLIER_MAX, FIGURE_EARLIER_MAX_LENGTH, type FigureEarlierChange } from "./figureRedraw";

/**
 * One thing done to a picture. Steps are only ever added, and which one is shown follows from the picture in the
 * document, so they stay true to it when it is undone there, closed without saving or taken back to an older version.
 */
export interface FigureStep {
  id: string;
  /** The picture it was done to; another picture in its place starts afresh. */
  assetId: string;
  at: number;
  /** Drawn from the original, changed as the teacher said, or put back to the original picture. */
  kind: "draw" | "revise" | "original";
  /** The step whose drawing was shown before, or null when the original was. */
  from: string | null;
  /** What the teacher asked for. */
  said?: string;
  /** What was drawn. A `draw` or `revise` without it did not work out. */
  redraw?: ChalkLeeImageRedraw;
  /** What was drawn was not put on the page but waits for the teacher. */
  waits?: true;
  /** Made in a copy of this document, which shares its steps. Told when read, never stored. */
  elsewhere?: true;
}

export type FigureStatus =
  | "none" | "running"
  /** Drawn and waiting, neither used nor turned down. */
  | "review"
  | "used"
  /** The teacher went back to the original picture, or took back the drawing in the document. */
  | "original"
  | "failed";

const same = (a: ChalkLeeImageRedraw, b: ChalkLeeImageRedraw) => a.svg === b.svg && a.tikz === b.tikz && a.fontSizePt === b.fontSizePt;
const own = (steps: readonly FigureStep[]) => steps.filter(step => !step.elsewhere);

/** The step whose drawing the picture shows; `hint` settles which when several drew the same. */
export function shownStep(steps: readonly FigureStep[], redraw: ChalkLeeImageRedraw | null, hint?: string): FigureStep | null {
  const matching = redraw ? steps.filter(step => step.redraw && same(step.redraw, redraw)) : [];
  return matching.find(step => step.id === hint) ?? matching.at(-1) ?? null;
}

/** The drawing the shown one took the place of. */
export function earlierStep(steps: readonly FigureStep[], shown: FigureStep | null): FigureStep | null {
  return steps.find(step => step.id === shown?.from && step.redraw) ?? null;
}

/** The last drawing that took the place of the shown one and was taken back. */
export function laterStep(steps: readonly FigureStep[], shown: FigureStep | null): FigureStep | null {
  return shown ? own(steps).findLast(step => step.from === shown.id && step.redraw) ?? null : null;
}

/** The last thing done that says which drawing the picture has, if any. */
const lastOutcome = (steps: readonly FigureStep[]) => own(steps).findLast(step => step.kind === "original" || step.redraw);

/** The drawing a picture that shows its original can have again without being drawn anew. */
export function keptStep(steps: readonly FigureStep[]): FigureStep | null {
  const last = lastOutcome(steps);
  return (last?.kind === "original" ? steps.find(step => step.id === last.from && step.redraw) : last) ?? null;
}

export function figureStatus(steps: readonly FigureStep[], redraw: ChalkLeeImageRedraw | null, running: boolean): FigureStatus {
  if (running) return "running";
  if (redraw) return "used";
  if (keptStep(steps)) return lastOutcome(steps)!.waits ? "review" : "original";
  return own(steps).length ? "failed" : "none";
}

/** The drawing that waits to be used or turned down, while the picture shows its original. `hint` is one gone back or forward to. */
export function pendingStep(steps: readonly FigureStep[], hint?: string): FigureStep | null {
  if (figureStatus(steps, null, false) !== "review") return null;
  return own(steps).find(step => step.id === hint && step.redraw) ?? keptStep(steps);
}

/** The lines only one of two sources has, unless they are too many to be of use. */
function changedLines(before: string, after: string): { removed: string; added: string } | null {
  const only = (source: string, other: string) => {
    const rest = new Map<string, number>();
    for (const line of other.split("\n")) rest.set(line, (rest.get(line) ?? 0) + 1);
    return source.split("\n").filter(line => {
      const left = rest.get(line) ?? 0;
      if (left) rest.set(line, left - 1);
      return !left;
    }).join("\n");
  };
  const removed = only(before, after), added = only(after, before);
  return Math.max(removed.length, added.length) <= FIGURE_EARLIER_MAX_LENGTH ? { removed, added } : null;
}

/**
 * What the teacher asked for since the shown drawing was drawn from the original, and what came of it, so the next
 * request can go on from there. Asked of another drawing, or in a copy of the document, it says nothing about this one.
 */
export function earlierChanges(steps: readonly FigureStep[], shown: FigureStep | null): FigureEarlierChange[] {
  const byId = new Map(steps.map(step => [step.id, step])), kept = new Set<string>();
  let root = shown;
  for (let step = shown; step && !kept.has(step.id); step = byId.get(step.from ?? "") ?? null) {
    kept.add(step.id);
    root = step;
    if (step.kind === "draw") break;
  }
  if (!root) return [];
  // A step always comes after the one it started from.
  const drawings = new Map([[root.id, root]]), changes: FigureEarlierChange[] = [];
  for (const step of steps) {
    const from = drawings.get(step.from ?? "");
    if (step.kind !== "revise" || !from || step.said === undefined) continue;
    if (step.redraw) drawings.set(step.id, step);
    if (step.elsewhere && !kept.has(step.id)) continue;
    changes.push({
      said: step.said, outcome: !step.redraw ? "failed" : kept.has(step.id) ? "kept" : "undone",
      ...(step.redraw ? changedLines(from.redraw!.tikz, step.redraw.tikz) : {})
    });
  }
  return changes.slice(-FIGURE_EARLIER_MAX);
}
