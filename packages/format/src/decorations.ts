import { chalkLeeSvgIssues } from "./graphic";
import type { ChalkLeeRunningValues } from "./running";
import type { ChalkLeePageAppearance, ChalkLeePageDecoration, ChalkLeeSpacing } from "./types";

export const CHALKLEE_PAGE_DECORATION_LIMIT = 12;

/** The paper upright, in points; landscape turns it. */
export function chalkLeePortraitPageSize(page: Pick<ChalkLeePageAppearance, "size" | "widthPt" | "heightPt">) {
  const [width, height] = page.size === "A3" ? [841.89, 1190.55] : page.size === "Letter" ? [612, 792] : page.size === "slide" ? [540, 960]
    : page.size === "custom" ? [page.widthPt ?? 595.28, page.heightPt ?? 841.89] : [595.28, 841.89];
  return { width, height };
}

/** The page as laid out, in points. */
export function chalkLeePageSize(page: Pick<ChalkLeePageAppearance, "size" | "orientation" | "widthPt" | "heightPt">) {
  const { width, height } = chalkLeePortraitPageSize(page);
  return page.orientation === "landscape" ? { width: height, height: width } : { width, height };
}

/**
 * A body page's margins, the page counted from 1: with `differentOddEven` an even page has its left and right
 * exchanged, the spine being on its right.
 */
export function chalkLeePageMargins(page: Pick<ChalkLeePageAppearance, "marginsPt" | "differentOddEven">, pageNumber = 1): ChalkLeeSpacing {
  const m = page.marginsPt;
  return page.differentOddEven && pageNumber % 2 === 0 ? { ...m, left: m.right, right: m.left } : m;
}

/**
 * How far a body page's sheet stands to the right of where it would with its margins as written, in points: the body
 * text keeps its place, the sheet moves round it.
 */
export function chalkLeePageShiftPt(page: Pick<ChalkLeePageAppearance, "marginsPt" | "differentOddEven">, pageNumber: number) {
  return chalkLeePageMargins(page, pageNumber) === page.marginsPt ? 0 : page.marginsPt.left - page.marginsPt.right;
}

/** Where each area sits on a page, in points from the page's top-left corner; a body page's number mirrors its margins. */
export function chalkLeePageDecorationArea(page: ChalkLeePageAppearance, place: ChalkLeePageDecoration["place"], pageNumber = 1) {
  const { width, height } = chalkLeePageSize(page);
  const m = chalkLeePageMargins(page, pageNumber);
  const top = m.top, bodyHeight = Math.max(0, height - m.top - m.bottom);
  if (place === "page") return { x: 0, y: 0, width, height };
  if (place === "left") return { x: 0, y: top, width: m.left, height: bodyHeight };
  if (place === "right") return { x: width - m.right, y: top, width: m.right, height: bodyHeight };
  return { x: m.left, y: top, width: Math.max(0, width - m.left - m.right), height: bodyHeight };
}

export function chalkLeePageDecorationShows(decoration: ChalkLeePageDecoration, page: number) {
  const pages = decoration.pages ?? "all";
  return pages === "all" || pages === "first" && page === 1 || pages === "rest" && page > 1
    || pages === "odd" && page % 2 === 1 || pages === "even" && page % 2 === 0;
}

const escapeXml = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);

/** Problems with a decoration a teacher's file or ChalkLee AI supplied; the drawing only ever shows as a picture. */
export function chalkLeePageDecorationIssues(decorations: readonly ChalkLeePageDecoration[] | undefined): string[] {
  const issues: string[] = [];
  if (!decorations) return issues;
  if (decorations.length > CHALKLEE_PAGE_DECORATION_LIMIT) issues.push(`页面装饰最多 ${CHALKLEE_PAGE_DECORATION_LIMIT} 个。`);
  decorations.forEach((decoration, index) => {
    const name = `第 ${index + 1} 个页面装饰`;
    issues.push(...chalkLeeSvgIssues(decoration.svg).map(issue => `${name}${issue}`));
  });
  return issues;
}

/** Whether a drawing writes the page number or the chapter, and so differs from page to page. */
export function chalkLeePageDecorationVaries(decoration: ChalkLeePageDecoration): boolean {
  return /\{(page|pages|chapter|section)\}/.test(decoration.svg);
}

/**
 * One picture for an area: the chosen decorations stacked in order, sized to the area. Given only the title, the
 * page's own fields are left empty.
 */
export function chalkLeePageDecorationPicture(decorations: readonly ChalkLeePageDecoration[], area: { width: number; height: number }, values: string | ChalkLeeRunningValues): string | null {
  if (!decorations.length || area.width <= 0 || area.height <= 0) return null;
  const fields: Partial<ChalkLeeRunningValues> = typeof values === "string" ? { title: values } : values;
  const layers = decorations.map(decoration => decoration.svg.trim()
    .replace(/\{(title|page|pages|chapter|section)\}/g, (_, field: keyof ChalkLeeRunningValues) => escapeXml(String(fields[field] ?? "")))
    // Each drawing fills the area; its own viewBox or percentages place what it draws.
    .replace(/^<svg\b([^>]*)>/i, (_, attributes: string) => `<svg${attributes.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, "")} width="100%" height="100%">`));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${area.width}pt" height="${area.height}pt" viewBox="0 0 ${area.width} ${area.height}">${layers.map(layer => layer.includes("xmlns=") ? layer : layer.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"')).join("")}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
