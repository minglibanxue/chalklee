import type { ChalkLeePageDecoration } from "@chalklee/format";
import { chalkLeeDecorationPresetMirrored, chalkLeeDecorationPresetName } from "./decorationPresets";
import { chalkLeeInColour, chalkLeeMainColour } from "./palettes";
import { isChalkLeeSeal, isChalkLeeWatermark } from "./paperMarks";

/** The pages a decoration is on: every one, the first, all but the first, or a book's right- or left-hand ones. */
export type ChalkLeeDecorationPages = NonNullable<ChalkLeePageDecoration["pages"]>;
/**
 * How it stands on a book's even pages, whose margins are the odd ones' the other way round: `same`, where it is on the
 * odd ones; `across`, on the other side as it is; `mirror`, on the other side and turned over.
 */
export type ChalkLeeDecorationEven = "same" | "across" | "mirror";

const ROOT = /^(\s*<svg\b)([^>]*)(>)/i;
export function chalkLeeSvgRootAttribute(svg: string, name: string): string | null {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(ROOT.exec(svg)?.[2] ?? "");
  return found ? found[1] ?? found[2] ?? null : null;
}
/** A drawing with one attribute of its root written, or taken off with null. */
export function chalkLeeWithSvgRootAttribute(svg: string, name: string, value: string | null): string {
  return svg.replace(ROOT, (_, open: string, attributes: string, close: string) => {
    const rest = attributes.replace(new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`, "gi"), "");
    return `${open}${value === null ? "" : ` ${name}="${value.replace(/[&<>"]/g, character => `&#${character.charCodeAt(0)};`)}"`}${rest}${close}`;
  });
}

const isPicture = (decoration: ChalkLeePageDecoration) => chalkLeeSvgRootAttribute(decoration.svg, "id") === "chalklee-picture";
/** A drawing made for this document, by a template or ChalkLee AI: neither a built-in one, a picture, the seal nor a watermark. */
export const isChalkLeeOwnDrawing = (decoration: ChalkLeePageDecoration) =>
  !isChalkLeeSeal(decoration) && !isChalkLeeWatermark(decoration) && !isPicture(decoration) && chalkLeeDecorationPresetName(decoration) === null;

/** One thing drawn on the page, as 装饰 lists it. */
export interface ChalkLeeDecorationItem {
  kind: "preset" | "picture" | "own";
  name: string;
  /** Its place among the page's decorations. */
  index: number;
  /** The place of its drawing for even pages, where a book's odd and even pages have one each. */
  evenIndex: number | null;
}

/** The place of the other half of a drawing made once for a book's odd pages and once for its even ones; null for any other. */
export function chalkLeeDecorationOtherHalf(decorations: readonly ChalkLeePageDecoration[], index: number): number | null {
  const pairs = halves(decorations);
  return pairs.get(index) ?? [...pairs].find(([, even]) => even === index)?.[0] ?? null;
}
/** Each odd half with its even one: the first drawing in the same area for the even pages not yet another's. */
function halves(decorations: readonly ChalkLeePageDecoration[]): Map<number, number> {
  const pairs = new Map<number, number>(), taken = new Set<number>();
  const named = (item: ChalkLeePageDecoration) => chalkLeeSvgRootAttribute(item.svg, "aria-label")?.trim() ?? "";
  decorations.forEach((odd, index) => {
    if (odd.pages !== "odd" || !isChalkLeeOwnDrawing(odd)) return;
    const even = decorations.findIndex((item, at) => !taken.has(at) && item.pages === "even" && item.place === odd.place && isChalkLeeOwnDrawing(item) && named(item) === named(odd));
    if (even < 0) return;
    taken.add(even);
    pairs.set(index, even);
  });
  return pairs;
}

/** What is drawn on the page but the seal and watermark, each once: a drawing with a half for each side of a book is one. */
export function chalkLeeDecorationItems(decorations: readonly ChalkLeePageDecoration[] | undefined): ChalkLeeDecorationItem[] {
  const all = decorations ?? [], pairs = halves(all), evens = new Set(pairs.values());
  const items = all.flatMap((decoration, index): ChalkLeeDecorationItem[] => {
    if (evens.has(index) || isChalkLeeSeal(decoration) || isChalkLeeWatermark(decoration)) return [];
    const preset = chalkLeeDecorationPresetName(decoration);
    if (preset !== null) return [{ kind: "preset", name: preset, index, evenIndex: null }];
    if (isPicture(decoration)) return [{ kind: "picture", name: "", index, evenIndex: null }];
    return [{ kind: "own", name: chalkLeeSvgRootAttribute(decoration.svg, "aria-label")?.trim() ?? "", index, evenIndex: pairs.get(index) ?? null }];
  });
  const pictures = items.filter(item => item.kind === "picture"), unnamed = items.filter(item => item.kind === "own" && !item.name);
  pictures.forEach((item, at) => { item.name = `图片${at + 1}`; });
  unnamed.forEach((item, at) => { item.name = unnamed.length > 1 ? `图案${at + 1}` : "图案"; });
  return items;
}

const viewWidth = (svg: string) => Number(/^\s*0[\s,]+0[\s,]+([\d.]+)[\s,]+[\d.]+\s*$/.exec(chalkLeeSvgRootAttribute(svg, "viewBox") ?? "")?.[1] ?? NaN);
/** Whether it can be turned over: drawn to a size of its own, and with no words to read backwards. */
export const chalkLeeDrawingTurns = (decoration: ChalkLeePageDecoration) => viewWidth(decoration.svg) > 0 && !/<text\b/i.test(decoration.svg);

/** How a picture or a drawing of this document's own stands on even pages. */
export function chalkLeeDecorationEven(decoration: ChalkLeePageDecoration): ChalkLeeDecorationEven {
  const even = chalkLeeSvgRootAttribute(decoration.svg, "data-even");
  return even === "mirror" || even === "across" ? even : "same";
}

function turnedOver(decoration: ChalkLeePageDecoration): ChalkLeePageDecoration {
  const root = ROOT.exec(decoration.svg)?.[0], end = decoration.svg.lastIndexOf("</svg>"), width = viewWidth(decoration.svg);
  if (!root || end < root.length || !(width > 0)) return decoration;
  return { ...decoration, svg: `${root}<g transform="matrix(-1 0 0 1 ${width} 0)">${decoration.svg.slice(root.length, end)}</g></svg>` };
}

/**
 * A decoration as an even page of a book whose odd and even pages differ draws it: a built-in one always turned over,
 * a picture or a drawing as it is set to stand there.
 */
export function chalkLeeDecorationOnEvenPage(decoration: ChalkLeePageDecoration): ChalkLeePageDecoration {
  if (chalkLeeDecorationPresetName(decoration) !== null) return chalkLeeDecorationPresetMirrored(decoration);
  const even = chalkLeeDecorationEven(decoration);
  if (even === "mirror") return chalkLeeDrawingTurns(decoration) ? turnedOver(decoration) : decoration;
  if (even === "same" || !isPicture(decoration)) return decoration;
  // A picture on the other side the right way up: its middle as far from the right edge as it was from the left.
  const width = viewWidth(decoration.svg), tag = /<image\b[^>]*>/.exec(decoration.svg)?.[0];
  const x = Number(/\sx="([-\d.]+)"/.exec(tag ?? "")?.[1]), across = Number(/\swidth="([\d.]+)"/.exec(tag ?? "")?.[1]);
  if (!tag || !(width > 0) || !Number.isFinite(x + across)) return decoration;
  return { ...decoration, svg: decoration.svg.replace(tag, tag.replace(/\sx="[-\d.]+"/, ` x="${Math.round((width - x - across) * 10) / 10}"`)) };
}

/** What can be set of a drawing of this document's own. */
export interface ChalkLeeDrawingSettings { opacity: number; pages: ChalkLeeDecorationPages; color: string | null; even: ChalkLeeDecorationEven }
export function chalkLeeDrawingSettings(decoration: ChalkLeePageDecoration, otherHalf?: ChalkLeePageDecoration): ChalkLeeDrawingSettings {
  const opacity = Number(chalkLeeSvgRootAttribute(decoration.svg, "opacity") ?? 1);
  return {
    opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(.1, opacity)) : 1, pages: otherHalf ? "all" : decoration.pages ?? "all",
    color: chalkLeeMainColour(otherHalf ? [decoration.svg, otherHalf.svg] : decoration.svg), even: chalkLeeDecorationEven(decoration)
  };
}

/** Drawings of one thing changed together, so the halves for odd and even pages stay alike. */
export function chalkLeeDrawingsChanged(drawings: readonly ChalkLeePageDecoration[], change: Partial<Omit<ChalkLeeDrawingSettings, "color">> & { color?: string }): ChalkLeePageDecoration[] {
  let svgs = drawings.map(drawing => drawing.svg);
  if (change.color) svgs = chalkLeeInColour(svgs, change.color);
  if (change.opacity !== undefined && Number.isFinite(change.opacity)) {
    const depth = Math.round(Math.min(1, Math.max(.1, change.opacity)) * 100) / 100;
    svgs = svgs.map(svg => chalkLeeWithSvgRootAttribute(svg, "opacity", depth < 1 ? String(depth) : null));
  }
  if (change.even) svgs = svgs.map(svg => chalkLeeWithSvgRootAttribute(svg, "data-even", change.even === "mirror" ? "mirror" : null));
  return drawings.map((drawing, at) => {
    const next = { ...drawing, svg: svgs[at] };
    // Halves have their pages by being halves.
    if (change.pages && drawings.length === 1) { if (change.pages === "all") delete next.pages; else next.pages = change.pages; }
    return next;
  });
}
