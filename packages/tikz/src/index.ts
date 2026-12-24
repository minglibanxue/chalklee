import { changedElements } from "./changes";
import { clearLabels, coveredLabels, crowdedLabels } from "./clear";
import { reordered } from "./order";
import { usualWidth } from "./edit";
import { changedSource, originOf, partsIn, type TikzChange, type TikzChanged, type TikzPart, type TikzPlace, type TikzSegment } from "./sheet";
import type { Rgb } from "./color";
import { TikzError } from "./error";
import type { Font } from "./label";
import { fitLineScale, mainLineWidth } from "./lines";
import { defineColor, environmentEnd, Picture, Provenance } from "./picture";
import { parseOptions, readCommand, readGroup, skipSpace, stripComments } from "./read";
import { MARGIN, TEX_POINT, writeSvg } from "./svg";
import { Tex } from "./tex";

export { TikzError } from "./error";
export { MAIN_LINE_PT } from "./lines";

export interface TikzOptions {
  /** Definitions from the document the picture is in, such as macros, colors and `\tikzset`. */
  definitions?: string;
  /** Size of the surrounding text in CSS points; 五号 (10.5) unless told. */
  fontSizePt?: number;
  /**
   * How many times as wide lines are drawn, so that main ones are `MAIN_LINE_PT` wide in a picture that is shown smaller
   * than it is drawn; 1 unless told. Circles that mark points get larger by as much as the lines get wider.
   */
  lineScale?: number;
  /** How many times smaller it is shown: dashes and patterns are drawn that much larger; 1 unless told. */
  spacingScale?: number;
  /** Starts the ids inside the SVG, for pages that hold several. */
  idPrefix?: string;
}

export interface TikzDrawing {
  /** A complete SVG that refers to nothing outside itself. */
  svg: string;
  /** Size in CSS points. */
  widthPt: number;
  heightPt: number;
  /** Where the top left corner is on the drawing, as `tikzParts` counts places; it only moves when the drawing grows there. */
  origin: TikzPlace;
  /** How far the baseline is above the bottom, for a picture inside a line of text. */
  baselinePt: number;
  /** How wide its main lines are in CSS points, 0 when it has none. */
  lineWidthPt: number;
  /** What its labels say, as written, such as `$A_1$`. */
  labels: string[];
  /** How big most of its labels are in CSS points, 0 when it has none. */
  textPt: number;
  /** What TikZ allows but hardly anyone means, such as a line that does not show, each with its line in the source. */
  warnings: string[];
}

const MAX_SOURCE = 200_000;
const textSize = ({ fontSizePt = 10.5 }: TikzOptions) => fontSizePt * TEX_POINT;
const NEUTRAL = new Set(["usetikzlibrary", "usepackage", "centering", "noindent", "par", "relax", "leavevmode", "protect"]);

/**
 * What changed between two versions of a figure, as an SVG to lay over the later one: what is new in blue and what is
 * gone in red. What is now in front of or behind something counts as new. Nothing when both look the same.
 */
export function tikzChanges(before: string, after: string, options: TikzOptions = {}): string | null {
  const earlier = drawPicture(before, options), later = drawPicture(after, options);
  const changed = changedElements(earlier, later, reordered(earlier.elements, later.elements));
  return changed.length ? writeSvg(changed, later.bounds, options.idPrefix ?? "", options.spacingScale ?? 1).svg : null;
}

/**
 * Moves the letters that name points off the lines they touch, to the nearest free spot beside their point, and returns
 * the source with these moves written into it as `xshift` and `yshift`. Nothing but these letters ever moves; a letter
 * stays where it is when nothing near its point is free.
 */
export function clearTikzLabels(source: string, options: TikzOptions = {}): string {
  return clearLabels(source, text => drawPicture(text, options), textSize(options));
}

/** The names of points that touch a line where they are, such as `A1`. */
export function coveredTikzLabels(source: string, options: TikzOptions = {}): string[] {
  return coveredLabels(drawPicture(source, options), textSize(options));
}

/** Every label, as written, that touches a line or another label where it is, unless it is filled to cover that. */
export function crowdedTikzLabels(source: string, options: TikzOptions = {}): string[] {
  return crowdedLabels(drawPicture(source, options), textSize(options));
}

export type { TikzChange, TikzChanged, TikzPart, TikzPlace, TikzSegment } from "./sheet";
export type { TikzDash, TikzFill, TikzLook } from "./edit";
export type { TikzArrows } from "./write";
export { labelWords as tikzWords } from "./wording";

/**
 * Everything in the drawing that can be changed on its own, in the order it is drawn: what one statement draws, each side
 * of a shape that has several long ones, and each label, also when a loop draws them.
 */
export function tikzParts(source: string, options: TikzOptions = {}): TikzPart[] {
  return partsIn(source, traced(options));
}

/**
 * The source after these changes, made one after the other, or nothing when one of them would change anything else too.
 * All keys are those of `tikzParts(source)`. Throws for words with a character that cannot be drawn.
 */
export function changeTikz(source: string, changes: readonly TikzChange[], options: TikzOptions = {}): TikzChanged | null {
  return changedSource(source, changes, traced(options));
}

/** The points the source has a name for, such as `A`, which may be drawn nowhere. */
export function tikzPoints(source: string, options: TikzOptions = {}): (TikzPlace & { name: string })[] {
  return drawPicture(source, options).namedPoints().filter(({ name }) => /^[\w\s']+$/.test(name)).map(({ name, at }) => ({ name, x: at.x, y: -at.y || 0 }));
}

/** How wide most lines are in pt, as `TikzPart` counts it; what is added is as wide unless told. 0 without any lines. */
export function tikzLineWidth(source: string, options: TikzOptions = {}): number {
  return usualWidth(drawPicture(source, options).elements);
}

/**
 * The largest `lineScale` up to `wanted` with which lines that run beside each other stay apart, so that two marks on a
 * side do not become one. It is below 1 only when `wanted` is.
 */
export function fitTikzLineScale(source: string, wanted: number, options: TikzOptions = {}): number {
  return fitLineScale(drawPicture(source, { ...options, lineScale: 1 }).elements, wanted);
}

/**
 * Draws one TikZ picture. Anything the engine does not support throws a `TikzError` naming it, so a figure is never
 * drawn with parts missing.
 */
export function renderTikz(source: string, options: TikzOptions = {}): TikzDrawing {
  const warnings = new Set<string>(), picture = drawPicture(source, options, warning => warnings.add(warning));
  const sizes = picture.labels.map(({ element: { inks, matrix: [a, b, c, d] } }) =>
    Math.sqrt(Math.abs(a * d - b * c)) * Math.max(0, ...inks.map(ink => ink.type === "glyph" || ink.type === "han" ? ink.size : 0))).sort((x, y) => x - y);
  const { svg, width, height } = writeSvg(picture.elements, picture.bounds, options.idPrefix ?? "", options.spacingScale ?? 1);
  return {
    svg, widthPt: width, heightPt: height, origin: originOf(picture), baselinePt: (picture.baselineHeight() + MARGIN) / TEX_POINT,
    lineWidthPt: mainLineWidth(picture.elements) / TEX_POINT, labels: picture.labels.map(label => label.text),
    textPt: (sizes[sizes.length >> 1] ?? 0) / TEX_POINT, warnings: [...warnings]
  };
}

/** Draws sources with what draws what, keeping the last few, as changes are tried against the same drawing over and over. */
function traced(options: TikzOptions): (source: string) => Picture {
  const kept = new Map<string, Picture>();
  return source => {
    const known = kept.get(source), picture = known ?? drawPicture(source, options, undefined, true);
    kept.delete(source);
    kept.set(source, picture);
    if (kept.size > 6) kept.delete(kept.keys().next().value!);
    return picture;
  };
}

/** With `traced`, the picture knows which statement draws what; the source must have no comments then. */
function drawPicture(source: string, options: TikzOptions, warn: (message: string) => void = () => {}, traced = false): Picture {
  if (source.length > MAX_SOURCE || (options.definitions?.length ?? 0) > MAX_SOURCE) throw new TikzError("代码太长。");
  const size = textSize(options);
  const plain: Font = { size, bold: false, italic: false, han: "song", color: [0, 0, 0] };
  const tex = new Tex(() => size), colors = new Map<string, Rgb>(), styles = new Map<string, string>();
  let drawn: Picture | undefined, line: number | undefined, text = "";

  const lineAt = (remaining: number) => text.slice(0, text.length - remaining).split("\n").length;
  const picture = (settings: string, body: string, bodyEnd: number) => {
    if (drawn) throw new TikzError("一次只能画一张图。");
    drawn = new Picture(tex, plain, colors, styles, options.lineScale ?? 1, options.spacingScale ?? 1);
    drawn.onStatement = remaining => { line = lineAt(bodyEnd + remaining); };
    drawn.onWarning = message => warn(line ? `第 ${line} 行：${message}` : message);
    const end = text.length - bodyEnd;
    if (traced && text.slice(0, end).endsWith(body)) drawn.provenance = new Provenance(end);
    tex.open();
    drawn.draw(settings, body);
  };

  /** Reads what is around the picture; `outside` is for definitions, which have no picture. */
  const read = (whole: string, outside: boolean) => {
    text = whole;
    let rest = whole;
    for (;;) {
      rest = rest.trimStart();
      if (!rest) return;
      tex.step();
      if (!outside && !drawn) line = lineAt(Math.min(rest.length, text.length));
      const command = readCommand(rest, 0);
      if (!command) throw new TikzError(`图的外面有多余的内容：${rest.slice(0, 30)}`);
      const { name, end } = command;
      const environment = name === "begin" ? readGroup(rest, end, "{") : undefined;
      if (!outside && environment?.body === "tikzpicture") {
        const settings = readGroup(rest, environment.end, "["), start = settings?.end ?? environment.end;
        const close = environmentEnd(rest, start, "tikzpicture");
        picture(settings?.body ?? "", rest.slice(start, close.start), rest.length - close.start);
        rest = rest.slice(close.end);
      } else if (!outside && name === "tikz") {
        const settings = readGroup(rest, end, "["), start = skipSpace(rest, settings?.end ?? end), group = readGroup(rest, start, "{");
        const close = group?.end ?? rest.indexOf(";", start) + 1;
        if (!close) throw new TikzError("\\tikz 后面没有内容。");
        picture(settings?.body ?? "", group?.body ?? rest.slice(start, close), rest.length - close);
        rest = rest.slice(close);
      } else if (name === "definecolor" || name === "colorlet") rest = rest.slice(defineColor(name, rest, end, colors));
      else if (name === "tikzset") {
        const group = readGroup(rest, end, "{");
        for (const { key, value } of parseOptions(group?.body ?? "")) {
          const style = /^(.+)\/\.style$/.exec(key);
          if (style && value !== undefined) styles.set(style[1], value);
          else styles.set("every picture", [styles.get("every picture"), value === undefined ? key : `${key}={${value}}`].filter(Boolean).join(","));
        }
        rest = rest.slice(group?.end ?? end);
      } else if (tex.has(name)) rest = tex.call(name, rest, end);
      else if (tex.isConditional(name)) rest = tex.choose(name, rest, end);
      else {
        const defined = tex.definition(name, rest, end);
        if (defined !== undefined) rest = rest.slice(defined);
        else if (NEUTRAL.has(name)) {
          const settings = readGroup(rest, end, "[");
          rest = rest.slice(name.startsWith("use") ? readGroup(rest, settings?.end ?? end, "{")?.end ?? end : end);
        } else throw new TikzError(`图的外面有不支持的 \\${name}。`);
      }
    }
  };

  try {
    if (options.definitions) read(stripComments(options.definitions), true);
    read(stripComments(source), false);
    if (!drawn) throw new TikzError("没有找到 tikzpicture。");
    drawn.baselineHeight();
    return drawn;
  } catch (error) {
    if (error instanceof TikzError) { error.line ??= line; throw error; }
    // Deeply nested sources run out of stack before they reach any limit.
    if (error instanceof RangeError) throw new TikzError("嵌套太深。", line);
    throw error;
  }
}
