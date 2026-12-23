import type { WordAssetUrls } from "../assetUrls";
import type { ChalkWordLayout, ChalkWordPage } from "../layout";
import type { WordPagePair, WordPageSettings, WordSection } from "../model";
import { leafBounds, sheetBounds } from "./paperGeometry";
import { paperBackground } from "./print";

const dashPatterns = [[], [2, 2], [6, 3], [8, 2, 2, 2], [8, 2, 2, 2, 2, 2], [16, 6, 8, 2, 2, 2]];

function divider(pair: WordPagePair, page: WordPageSettings) {
  if (!pair.rule) return "";
  const { color, opacity, width, dash } = pair.rule;
  const pattern = dashPatterns[dash]?.map(n => n * width).join(" ");
  const x = (page.width + page.left - page.right) / 2;
  return `<svg width="100%" height="100%" style="position:absolute;inset:0" aria-hidden="true">` +
    `<path d="M${x} ${page.top}V${page.height - page.bottom}" stroke="${color}" stroke-opacity="${opacity}" ` +
    `stroke-width="${width}"${pattern ? ` stroke-dasharray="${pattern}"` : ""}/></svg>`;
}

export function leafArtwork(pair: WordPagePair, leaf: WordPageSettings, urls: WordAssetUrls, number: number) {
  if (!pair.overlay) return "";
  const layer = paperBackground({ odd: pair.overlay }, urls, false, number);
  if (!layer) return "";
  return `<div style="position:absolute;top:0;left:${leaf.left - pair.sheet.left}px;width:${pair.sheet.width}px;height:100%">${layer}</div>`;
}

function composeSheet(pair: WordPagePair, leaves: ChalkWordPage[]): ChalkWordPage {
  const first = leaves[0], last = leaves[leaves.length - 1];
  const number = first.number ?? 1;
  const sheet = sheetBounds(pair, number);
  const page = { ...sheet, header: first.page.header, footer: first.page.footer };
  const bodyTop = Math.min(...leaves.map(item => item.bodyTop ?? item.page.top));
  const blocks: NonNullable<ChalkWordPage["blocks"]> = [];
  const sections = new Set<number>();
  let fills = "", background = "", html = "", drawings = "", header = "", footer = "";
  let contentHeight = 0;
  for (const item of leaves) {
    const bounds = leafBounds(pair, item.number ?? number);
    const x = item.number && item.number % 2 === 0 ? page.width - bounds.width : 0;
    const offset = x + bounds.left - page.left;
    const y = (item.bodyTop ?? item.page.top) - bodyTop;
    const position = `position:absolute;left:${offset}px;width:${bounds.width - bounds.left - bounds.right}px`;
    // The page clip must not expose lines allocated to the next leaf.
    html += `<div style="${position};top:${y}px;height:${item.contentHeight}px;clip-path:inset(0 -${bounds.right}px 0 -${bounds.left}px)">${item.html}</div>`;
    if (item.header) header += `<div style="${position};top:${(item.page.header ?? 16) - (page.header ?? 16)}px">${item.header}</div>`;
    if (item.footer) footer += `<div style="${position};bottom:${(item.page.footer ?? 16) - (page.footer ?? 16)}px">${item.footer}</div>`;
    const layer = (value?: string) => value
      ? `<div style="position:absolute;left:${x}px;top:0;width:${bounds.width}px;height:100%;overflow:clip">${value}</div>` : "";
    if (item.sheetFill) {
      // The fill is in sheet coordinates, with each half clipped to
      // its own format. A single leaf supplies the whole paper color.
      fills += leaves.length === 1 ? item.sheetFill : layer(
        `<div style="position:absolute;left:${-x}px;top:0;width:${page.width}px;height:100%">${item.sheetFill}</div>`);
    }
    background += layer(item.background);
    drawings += layer(item.drawings);
    for (const b of item.blocks ?? []) blocks.push(y ? { ...b, top: b.top + y, bottom: b.bottom + y } : b);
    for (const i of item.sectionIndices ?? [item.sectionIndex!]) sections.add(i);
    contentHeight = Math.max(contentHeight, y + item.contentHeight);
  }
  return { page, bodyTop, bodyHeight: page.height - bodyTop - page.bottom,
    html, header, footer, contentHeight, blocks, drawings: drawings + divider(pair, page),
    background: fills + (first.sheetBackground ?? "") + background,
    number, numberFormat: first.numberFormat, restartsNumbering: first.restartsNumbering, endsWithBreak: last.endsWithBreak,
    sectionIndex: first.sectionIndex, sectionIndices: [...sections] };
}

/** Page fields are resolved on numbered leaves. Navigation and the
 * preview use physical sheets. An initial even leaf leaves the left
 * half empty, and a change of master always starts a new sheet. */
export function pairPages(layout: ChalkWordLayout, sections: WordSection[]): ChalkWordLayout {
  if (!sections.some(section => section.printPair)) return layout;
  const pages: ChalkWordPage[] = [], indices: number[] = [];
  const pairing = (item?: ChalkWordPage) => item?.sectionIndex === undefined ? undefined : sections[item.sectionIndex]?.printPair;
  for (let i = 0; i < layout.pages.length; i++) {
    const item = layout.pages[i], pair = pairing(item);
    indices.push(pages.length + 1);
    if (!pair) { pages.push(item); continue; }
    const next = layout.pages[i + 1];
    const leaves = [item];
    if ((item.number ?? 1) % 2 && pairing(next)?.master === pair.master && next.number && next.number % 2 === 0) {
      leaves.push(next);
      indices.push(pages.length + 1);
      i++;
    }
    pages.push(composeSheet(pair, leaves));
  }
  const outline = layout.outline.map(item => ({ ...item, target: { page: indices[item.target.page - 1] ?? item.target.page } }));
  return { ...layout, pages, outline };
}
