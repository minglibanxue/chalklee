import { paragraph, type WordAsset, type WordBlock, type WordPaperLayer, type WordSection } from "../model";
import { drawEdge, edgeStyles } from "./edge";
import { defaultTextSize, paperScale } from "./metrics";
import type { Binary } from "./binary";
import { draw, isCanvas, masterLayers, type DrawingStyles, type Layer } from "./drawing";
import { printColor, type paperSettings } from "./styles";

/** Numbered text pages can have two empty canvases and a separate
 * footer field. Bits 2–4 select the vertical edge, 5–7 the alignment.
 * Inside and outside numbering alternate by printed page number. */
function plainFooter(data: Binary, start: number, end: number, styles: DrawingStyles) {
  const second = start + 82, pos = second + 55;
  if (pos + 12 > end || data.int(start + 28) || !isCanvas(data, second) || data.int(second + 28)
      || ![0x06, 0x26, 0x46, 0x66, 0x86].includes(data.word(pos)) || data.word(pos + 8) !== 0xfeff || data.byte(pos + 10) !== 255) return;
  const length = data.byte(pos + 11);
  if (length > 64 || pos + 12 + length * 2 > end) return;
  let format: string;
  try { format = data.text(pos + 12, length); } catch { return; }
  if (!/^[^#\x00-\x1f]*#n[^#\x00-\x1f]*$/.test(format)) return;
  const [prefix, suffix] = format.split("#n");
  const block = paragraph("");
  block.textStyle = { size: 12, ...styles.fonts.get(data.word(pos + 2)) };
  block.inlines = [{ kind: "text", text: prefix, style: {} }, { kind: "page-number" }, { kind: "text", text: suffix, style: {} }];
  const align = data.word(pos) >> 5;
  const inset = data.signedWord(pos + 6) * 40 * paperScale;
  if (align !== 1 && Math.abs(inset) > 500) return;
  const side = (right: boolean): typeof block.style => right ? { align: "right", right: inset } : { align: "left", left: inset };
  block.style = align === 1 ? { align: "center" } : side(align === 2 || align === 4);
  const even = align >= 3 ? { ...block, style: side(align === 3) } : undefined;
  return { block, even, offset: data.signedWord(pos + 4) * 40 * paperScale + (block.textStyle.size ?? 12) };
}

/** Resolve paper variants and the document-local palette before decoding
 * inline pictures. The same palette is used for the stationery and figures. */
export function sectionMasters(data: Binary, masters: ReturnType<typeof paperSettings>, starts: number[],
  palettes: Map<number, string[]>, fallback: DrawingStyles) {
  let layers: Layer[];
  try { layers = masterLayers(data, starts[0]); } catch { return; }
  const byKey = new Map(masters.map((m, i) => {
    const end = masters[i + 1]?.start ?? starts[0];
    const primary = layers.find(l => l.start === m.start);
    // The style mask precedes the optional first and facing canvases, in
    // that order. An empty canvas still consumes its slot in the stream.
    const pos = primary?.end ?? end;
    const mask = pos < end ? data.word(pos - 4) : 0;
    const cover = mask & 0x100 ? layers.find(l => l.start === pos) : undefined;
    const facing = mask & 0x200 ? layers.find(l => l.start >= pos + (mask & 0x100 ? 1 : 0) && l.start < end) : undefined;
    const mirror = !!facing && mask === 0x200;
    const palette = pos < end && pos - m.start >= 23 && data.word(pos - 21) === 8
      ? palettes.get(data.word(pos - 23)) : undefined;
    const styles = palette ? { ...fallback, palette } : fallback;
    const footer = !primary ? plainFooter(data, m.start, end, styles) : undefined;
    return [m.key, { ...m, primary, cover, facing, mirror, styles, footer }] as const;
  }));
  if (byKey.size !== masters.length) return;
  const sections = starts.map(start => {
    // The first page is preceded by the page-list count. Only the
    // reference inside the page property record identifies the master.
    if (start < 95 || data.word(start - 95) !== 0x2001 || data.word(start - 69) !== 0x2020) return;
    return byKey.get(data.word(start - 81));
  });
  return sections.every(m => m !== undefined) ? sections : undefined;
}

/** A master can occur several times. Render its artwork once, after the
 * body, so a damaged or oversize background cannot displace illustrations. */
export function textSections(data: Binary, sections: NonNullable<ReturnType<typeof sectionMasters>>, starts: number[], offsets: number[],
  blocks: WordBlock[], images: Map<number, WordAsset>, assets: WordAsset[], bytes: number) {
  const cache = new Map<number, WordSection["paperArt"]>();
  const result: WordSection[] = [], used: typeof sections = [];
  for (const [index, master] of sections.entries()) {
    const body = blocks.slice(offsets[index], offsets[index + 1]);
    if (!master || !body.length) continue;
    const { page, key, primary, cover, facing, mirror, styles, footer } = master;
    if (!cache.has(key)) {
      const render = (layer: Layer | undefined, flip = false): WordPaperLayer | undefined => {
        if (!layer) return;
        const fields: WordPaperLayer["fields"] = [];
        const bounds = flip ? { ...page, left: page.right, right: page.left } : page;
        let drawing;
        try {
          drawing = draw(data, layer.start, layer.end, images, styles, undefined, undefined, undefined, { page: bounds, fields });
        } catch { return; }
        if (!drawing || bytes + drawing.asset.bytes.length > 64 * 1024 * 1024) return;
        bytes += drawing.asset.bytes.length;
        return { asset: assets.push(drawing.asset) - 1, fields };
      };
      const odd = render(primary);
      cache.set(key, odd || footer ? { odd, first: render(cover), even: render(facing, mirror), mirror, theme: styles.theme } : undefined);
    }
    used.push(master);
    const start = data.word(starts[index] - 71);
    result.push({ blocks: body, page: footer ? { ...page, footer: Math.max(0, Math.min(page.bottom, page.bottom - footer.offset)) } : page,
      header: [], footer: footer ? [footer.block] : [],
      ...(footer?.even ? { evenAndOddHeaders: true, evenFooter: [footer.even] } : {}),
      paperArt: cache.get(key), pageNumberStart: start || undefined });
  }
  return result.length ? { sections: result, masters: used } : undefined;
}

/** Paragraph graphics belong to the document's style sheet, even when
 * no master matches. Add them after all illustrations and page layers. */
export function decorateSections(data: Binary, sections: WordSection[], assets: WordAsset[],
  sheet: { edgeStart: number; inks: Map<number, number> }, limit: number,
  fallback: DrawingStyles, images: Map<number, WordAsset>, masters?: ReturnType<typeof sectionMasters>) {
  const edges = edgeStyles(data, sheet.edgeStart, limit, images);
  const { inks } = sheet;
  let bytes = assets.reduce((n, asset) => n + asset.bytes.length, 0);
  const decorations = new Map<number, number>();
  for (const [index, section] of sections.entries()) {
    const { blocks: body, page } = section;
    const master = masters?.[index];
    const styles = master?.styles ?? fallback;
    const key = master?.key ?? 0;
    const enable = () => {
      if (master) section.paperArt ??= { mirror: false, theme: styles.theme };
      else section.paragraphTheme = styles.theme;
    };
    const font = (id: number) => {
      const ink = inks.get(id);
      return { ...styles.fonts.get(id), ...(ink !== undefined ? { color: printColor(ink, styles) } : {}) };
    };
    for (const block of body) {
      if (block.kind !== "paragraph" || !block.print) continue;
      if (block.print.box?.fill || block.print.box?.color) enable();
      if (block.print.edge === undefined || !edges.size) continue;
      if (!block.heading && block.styleId !== "ee-question" && block.styleId !== "ee-prose") continue;
      const id = block.print.edge, edge = edges.get(id);
      if (!edge) continue;
      const scale = paperScale * (block.print.font?.size ?? defaultTextSize) / edge.size;
      const width = edge.width * scale, height = edge.height * scale;
      if (width > page.width || height > page.height / 2 || width < 1 || height < 1) continue;
      const ref = key * 65536 + id;
      if (!decorations.has(ref)) {
        if (bytes >= 64 * 1024 * 1024) continue;
        const art = drawEdge(edge, styles, images);
        bytes += art.bytes.length;
        decorations.set(ref, bytes <= 64 * 1024 * 1024 ? assets.push(art) - 1 : -1);
      }
      const asset = decorations.get(ref)!;
      if (asset < 0) continue;
      enable();
      block.print.decoration = { asset, width, height, full: edge.full, labelX: edge.labelX * scale, labelY: edge.labelY * scale,
        start: edge.start * scale, end: edge.end * scale, baseline: edge.baseline * scale, align: edge.align,
        marker: font(edge.markerFont), body: font(edge.bodyFont) };
    }
  }
}
