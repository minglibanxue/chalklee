import type { WordPagePair, WordPageSettings, WordSection } from "../model";
import { penWidths } from "./columns";
import { paperScale } from "./metrics";
import { inkOpacity, printColor } from "./styles";

type Palette = { palette: string[]; theme: string };
type Settings = { options: number; gutter: number; gap: number; ink: number; dash: number; weight: number };

/** Dimensions here refer to the entire sheet. The text and its
 * headers flow within a single leaf. Twin leaves share the two outer
 * margins and the space at the fold. */
export function paperGeometry(master: number, source: WordPageSettings, settings: Settings, styles: Palette) {
  const { options, gutter, gap, ink, dash, weight } = settings;
  const mode = options >> 3 & 7;
  const page = { ...source };
  let pair: WordPagePair | undefined;
  const vertical = mode === 2 && !(options & 1);
  const mirror = mode === 1 || mode === 2 || mode === 5 || mode === 6;
  if (gutter < 0 || ((mode === 3 || mode === 4) && gap < 0)) throw new RangeError();
  if (mode === 0 && (options & 2) || vertical) page.top += gutter * paperScale;
  else page.left += gutter * paperScale;
  if (mode === 3 || mode === 4) {
    const width = penWidths[weight];
    const rule = options & 4 && ink && width
      ? { color: printColor(ink, styles), opacity: inkOpacity(ink), width: width * 4 * paperScale, dash } : undefined;
    pair = { master, sheet: { ...page }, gap: gap * paperScale, mirror: mode === 4, rule };
    Object.assign(page, leafBounds(pair, 1));
  } else if (vertical) page.height = half(page.height);
  else if (mode === 2 || mode === 5 || mode === 6) {
    page.width = half(page.width);
    if (mode === 6) [page.left, page.right] = [page.right, page.left];
  }
  if (page.left + page.right >= page.width || page.top + page.bottom >= page.height) throw new RangeError();
  return { page, mirror, mirrorVertical: vertical || undefined, pair };
}

// The paper grid is integral even when the two sides differ by one unit.
function half(px: number) {
  return Math.trunc(Math.round(px / paperScale) / 2) * paperScale;
}

export function sheetBounds(pair: WordPagePair, number: number) {
  const { sheet, mirror } = pair;
  return mirror && ((number - 1) & 2) ? { ...sheet, left: sheet.right, right: sheet.left } : sheet;
}

export function leafBounds(pair: WordPagePair, number: number) {
  const sheet = sheetBounds(pair, number);
  const leftWidth = half(sheet.width - sheet.left - sheet.right - pair.gap);
  const right = number % 2 === 0;
  const edge = sheet.left + leftWidth + half(pair.gap);
  return right ? { width: sheet.width - edge, left: pair.gap - half(pair.gap), right: sheet.right }
    : { width: edge, left: sheet.left, right: half(pair.gap) };
}

/** Running tables extend away from the text rectangle. Only their
 * outer edges depend on how tall their contents turn out to be. */
export function runningMargins(page: WordPageSettings, gap: NonNullable<WordSection["printRunningGap"]>, header: number, footer: number) {
  return {
    ...page,
    ...(header ? { header: page.top - gap.header - header } : {}),
    ...(footer ? { footer: page.bottom - gap.footer - footer } : {})
  };
}

export function reverseMargins(page: WordPageSettings, vertical?: boolean) {
  return vertical ? { ...page, top: page.bottom, bottom: page.top } : { ...page, left: page.right, right: page.left };
}
