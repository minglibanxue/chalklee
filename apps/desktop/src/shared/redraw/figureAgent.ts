import type { ChalkLeeImageRedraw } from "@chalklee/format";
import type { FigureStatus } from "./figureHistory";
import type { FigureEarlierChange } from "./figureRedraw";

/** What an AI asks of the window about the pictures of one document. */
export type FigureAgentRequest =
  | { operation: "list" }
  | { operation: "look"; imageId: string }
  /** A drawing the AI made. `assetId` is the picture it was made from, `before` the source it was changed from. */
  | { operation: "keep"; imageId: string; assetId: string; redraw: ChalkLeeImageRedraw; before: string | null; said?: string; changed: string | null }
  | { operation: "decide"; imageId: string; use: boolean }
  /** Draws with the app's own model; without pictures, all that have not been drawn or turned down. */
  | { operation: "start"; imageIds?: string[] }
  | { operation: "stop" }
  /** Draws all redrawn pictures with lines and text this many times as large as now, as the teacher asked in `said`. */
  | { operation: "style"; lines: number; text: number; said: string }
  /** Makes the pictures clear without a model; without pictures, all of them. */
  | { operation: "clarify"; imageIds?: string[] };

/** What making pictures clear came to: those made clear, those that were already, and those it could not be done to. */
export interface FigureClarifiedCount { clarified: number; already: number; skipped: number }

export interface FigureStyled {
  changed: number;
  /** Already as large or small as they may be, or with lines that would run together. */
  unchanged: number;
  /** Text was left as large as it is in these, as it would touch more. */
  crowded: number;
  /** Being drawn at the moment. */
  busy: number;
}

export interface FigureAgentItem {
  imageId: string;
  status: FigureStatus | "waiting";
  /** The beginning of the question it belongs to. */
  question: string;
  problem?: string;
}

export interface FigureAgentLook extends FigureAgentItem {
  assetId: string;
  /** The original's size in px and how wide it is on the page. */
  size: { width: number; height: number };
  widthPt: number;
  /** Earlier requests of the teacher for this drawing. */
  earlier: FigureEarlierChange[];
  /** The original as a PNG data URL. */
  original: string;
  drawing?: {
    redraw: ChalkLeeImageRedraw;
    /** Whether it is on the page rather than waiting. */
    used: boolean;
    current: string;
    difference: string | null;
  };
}
