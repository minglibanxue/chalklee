import type { ChalkLeeImageRedraw } from "@chalklee/format";

/** A part of a picture, as shares of its width and height. */
export interface FigureArea { x: number; y: number; width: number; height: number }

/** Something the teacher asked for before, and what came of it. */
export interface FigureEarlierChange {
  said: string;
  /** Still in the drawing, taken back since, or never made. */
  outcome: "kept" | "undone" | "failed";
  /** The lines of the source it took out and those it put in. */
  removed?: string;
  added?: string;
}

export interface FigureRedrawRequest {
  /** Names the run, for stopping it. */
  id: string;
  /** The original as a PNG data URL, with a red frame when the teacher marked a place on it. */
  original: string;
  /** The original's size in px, which the drawing takes. */
  size: { width: number; height: number };
  /** How wide the picture is on the page, which decides how big its labels have to be. */
  widthPt: number;
  /** The teacher wants it drawn although the model said it cannot be drawn well. */
  anyway?: boolean;
  /**
   * What the question around the picture says, to read its words and relations right by. Answers are left out unless
   * the picture is in one.
   */
  question?: string;
  /** Changes a redrawn picture as the teacher says, instead of drawing it anew. */
  revise?: {
    redraw: ChalkLeeImageRedraw;
    /** The drawing as it is now, as a PNG data URL, framed like the original. */
    current: string;
    said: string;
    marked: boolean;
    /** Earlier changes to this drawing, oldest first, as what is said may go on from them. */
    earlier?: FigureEarlierChange[];
  };
  /** Has a drawing the teacher has not seen yet compared with the original, and what differs mended. */
  review?: {
    redraw: ChalkLeeImageRedraw;
    /** The drawing as it is, as a PNG data URL. */
    current: string;
  };
}

export type FigureRedrawResult =
  /**
   * `changed` is an SVG of what a change added and took away, to lay over the drawing. What the model says it did is
   * left out, as it often is not what the drawing shows.
   */
  | { status: "done"; redraw: ChalkLeeImageRedraw; changed: string | null }
  /** A review found nothing that differs. */
  | { status: "same" }
  /** A picture that lines, shapes and text cannot show well, such as 照片, which can still be drawn `anyway`. */
  | { status: "unsupported"; kind: string }
  /** The model's replies could not be used; nothing is tried again by itself. */
  | { status: "failed" }
  /** No model service is set up to draw with; an AI app outside ChalkLee can still draw it. */
  | { status: "no-model" }
  | { status: "cancelled" };

export const FIGURE_SAID_MAX_LENGTH = 500;
/** How much of the question goes along with a picture to be drawn. */
export const FIGURE_QUESTION_MAX_LENGTH = 2000;
export const FIGURE_EARLIER_MAX = 6;
/** How much of a change's removed or added lines is sent along, each. */
export const FIGURE_EARLIER_MAX_LENGTH = 1500;

/**
 * Applies the SEARCH/REPLACE blocks of a reply. Every SEARCH must be in the source exactly once and none may overlap,
 * so nothing else can change; otherwise nothing is applied and `error` says what is wrong.
 */
export function applyFigureEdits(source: string, reply: string): { text: string } | { error: string } {
  // What parts the two stands on a line of its own: comments in the source, such as “% ===== A =====”, end like it.
  const edits = [...reply.replace(/\r/g, "").matchAll(/<{5,} ?SEARCH\n([\s\S]*?)\n?^={5,}[ \t]*\n([\s\S]*?)\n?>{5,} ?REPLACE/gm)].map(match => ({ search: match[1], replace: match[2] }));
  if (!edits.length) return { error: "没有找到按格式写的替换" };
  const spans: Array<{ from: number; to: number; replace: string }> = [];
  for (const { search, replace } of edits) {
    const count = search.trim() ? source.split(search).length - 1 : 0;
    if (count !== 1) return { error: `SEARCH 在源码中出现了 ${count} 次，应为 1 次：\n${search.slice(0, 200)}` };
    const from = source.indexOf(search);
    spans.push({ from, to: from + search.length, replace });
  }
  spans.sort((a, b) => a.from - b.from);
  if (spans.some((span, i) => i > 0 && span.from < spans[i - 1].to)) return { error: "替换之间有重叠" };
  let text = "", at = 0;
  for (const span of spans) { text += source.slice(at, span.from) + span.replace; at = span.to; }
  return { text: text + source.slice(at) };
}

/** A point's name, such as A, A1 or A′. */
const POINT = "[A-Z]\\d?′*";
const SHAPES = "△|∠|⊙|▱|□|四边形|三角形|平行四边形|矩形|长方形|菱形|正方形|梯形|线段|直线|射线|弦|直径|半径|弧|对角线|边";
const RELATIONS = "=|⊥|∥|≌|∽|//";

/** Formulas and typed signs written one way: `\triangle A_{1}B` and `△A₁B` both become △A1B. */
const plainPoints = (text: string) => text
  .replace(/\\(?:triangle|bigtriangleup)(?![A-Za-z])/g, "△").replace(/\\angle(?![A-Za-z])/g, "∠").replace(/\\odot(?![A-Za-z])/g, "⊙").replace(/\\square(?![A-Za-z])/g, "□")
  .replace(/\\perp(?![A-Za-z])/g, "⊥").replace(/\\parallel(?![A-Za-z])/g, "∥").replace(/\\cong(?![A-Za-z])/g, "≌").replace(/\\(?:sim|backsim)(?![A-Za-z])/g, "∽")
  .replace(/\\prime(?![A-Za-z])/g, "′").replace(/\^\{?(′+)\}?/g, "$1").replace(/['’]/g, "′")
  .replace(/_\{?(\d)\}?/g, "$1").replace(/[₀-₉]/g, digit => String(digit.charCodeAt(0) - 0x2080))
  .replace(/\\[A-Za-z]+/g, " ").replace(/[{}$]/g, "").replace(/([△∠⊙▱□=⊥∥≌∽])\s+/g, "$1").replace(/\s+([=⊥∥≌∽])/g, "$1");

/**
 * Points the question names that no label of its figure shows. Letters count only where they clearly name points, as in
 * 点 D, △ABC or AB=AC, so units and option letters do not.
 */
export function missingFigurePoints(question: string, labels: readonly string[]): string[] {
  const text = plainPoints(question), named = new Set<string>();
  const collect = (run: string) => { for (const [point] of run.matchAll(new RegExp(POINT, "g"))) named.add(point); };
  for (const [, run] of text.matchAll(new RegExp(`(?:${SHAPES})\\s*((?:${POINT}){1,8})(?![A-Za-z])`, "g"))) collect(run);
  for (const [, run] of text.matchAll(new RegExp(`点\\s*(${POINT}(?:\\s*[、，,和与及]\\s*(?:点\\s*)?${POINT}(?![A-Za-z]))*)(?![A-Za-z])`, "g"))) collect(run);
  for (const [, run] of text.matchAll(new RegExp(`(?<![A-Za-z])((?:${POINT}){2})(?=${RELATIONS})`, "g"))) collect(run);
  for (const [, run] of text.matchAll(new RegExp(`(?:${RELATIONS})((?:${POINT}){2})(?![A-Za-z])`, "g"))) collect(run);
  const shown = new Set<string>();
  for (const label of labels) {
    const own = plainPoints(label).replace(/[\s()（），,、]/g, "");
    if (new RegExp(`^(?:${POINT})+$`).test(own)) for (const [point] of own.matchAll(new RegExp(POINT, "g"))) shown.add(point);
  }
  return [...named].filter(point => !shown.has(point)).sort();
}

/** A picture handed to an AI app outside ChalkLee: its id, and how the teacher knows it, such as “第 18 题”. */
export interface FigureHandOffItem { imageId: string; question: string | null }

/**
 * Text a teacher pastes into an AI app outside ChalkLee to draw pictures of a document, or change one, through ChalkLee
 * MCP. The ids find the pictures; the questions let the teacher see which they are.
 */
export function figureRedrawInstruction(relativePath: string, figures: readonly FigureHandOffItem[], said?: string): string {
  const where = `ChalkLee 当前工作区的「./${relativePath}」中`;
  const one = (figure: FigureHandOffItem) => `${figure.question ? `${figure.question}的` : "的一张"}${said === undefined ? "图" : "重画图"}（imageId ${figure.imageId}）`;
  if (said !== undefined && figures.length === 1) return `请通过已连接的 ChalkLee MCP，修改 ${where}${one(figures[0])}：${said}`;
  if (figures.length === 1) return `请通过已连接的 ChalkLee MCP，重画 ${where}${one(figures[0])}，画好后我在 ChalkLee 中核对。`;
  const listed = figures.map(figure => figure.question ? `${figure.imageId}（${figure.question}）` : figure.imageId).join("、");
  return `请通过已连接的 ChalkLee MCP，重画 ${where}的 ${figures.length} 张题图，画好后我在 ChalkLee 中逐张核对。imageId：${listed}`;
}
