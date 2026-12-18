import { defaultPage, paragraph, type TextStyle, type WordAsset, type WordDocument, type WordInline, type WordBlock, type WordPrintMathRun } from "../model";
import { bullets, characterStyles, chineseOrdinal, paperSettings, printColor } from "./styles";
import { decorateSections, formSections, sectionMasters, textSections } from "./paper";
import { slideLayout } from "./slides";
import { readTable } from "./table";
import { Binary, frameEnd, readLine } from "./binary";
import { answerSpaces, defaultTextSize, indentStyles, paperScale, paragraphDetails, paragraphLength, paragraphMetrics } from "./metrics";
import { draw, drawingTheme, isCanvas, masterLayers, nextDrawing, pictures, type Layer, type Thumbnail } from "./drawing";
import { appendEquation, readEquation } from "./formula";

interface Style {
  type: number; series: number; example: boolean; pageBreak: boolean; centered?: boolean;
  tabs?: number; edge?: number; indent?: number; indents?: number[]; frame?: number;
  bullet?: number; illustrated?: boolean; ordinal?: boolean; topic?: boolean;
  numbering?: { format?: number; prefix: string; suffix: string };
}
const invalid = "这份 EE 文档的格式暂不支持或文件不完整。可以在 EE 中导出为 PDF 后再转换。";

/** Paragraph style keys are local to a document, including the keys for question families.
 * The bit mask specifies which optional two-byte references are present. */
function styles(data: Binary, until: number) {
  if (data.byte(8) === 0x2a) return { table: earlyStyles(data, until), paper: undefined };
  let largest = new Map<number, Style>(), boundary = 0, after = 0;
  for (let start = 20; start + 13 < until; start++) {
    if ((data.byte(start + 11) & 0xfc) !== 0xe4 || !(data.byte(start + 6) & 1)) continue;
    const count = data.word(start), last = data.word(start + 2);
    if (count <= largest.size || last > 4096 || count > last + 1 || start + 4 + count * 9 > until) continue;
    const table = new Map<number, Style>();
    let p = start + 4;
    while (p + 9 <= until && table.size < count) {
      const key = data.word(p), flags = data.byte(p + 2);
      if (key > last || table.has(key) || !(flags & 1)) break;
      const type = data.byte(p + 3), series = data.byte(p + 5);
      const style: Style = { type, series, example: false, centered: data.byte(p + 4) === 8, pageBreak: !!(data.byte(p + 8) & 16) };
      p += 9;
      for (let mask = 2; mask <= 128; mask *= 2) {
        if (!(flags & mask)) continue;
        if (p + 2 > until) { p = until + 1; break; }
        if (mask === 2) style.indent = data.word(p);
        if (mask === 4) style.tabs = data.word(p);
        if (mask === 8) style.bullet = data.word(p);
        if (mask === 16) style.frame = data.word(p);
        p += 2;
      }
      table.set(key, style);
    }
    if (table.size === count && table.has(last) && p <= until) { largest = table; boundary = start; after = p; }
  }
  const { markers, start } = bullets(data, boundary);
  const { table: indents, end } = indentStyles(data, start || boundary, new Set([...largest.values()].flatMap(s => s.indent ? [s.indent] : [])));
  for (const style of largest.values()) {
    if (style.indent !== undefined) style.indents = indents.get(style.indent);
    if (style.bullet === undefined) continue;
    const marker = markers.get(style.bullet);
    if (!marker) continue;
    style.illustrated = marker.illustrated;
    style.edge = marker.edge;
    if (marker.illustrated) style.numbering = marker;
    style.ordinal = marker.format === 4 && !marker.prefix && marker.suffix === "、";
    if (style.type === 8 && style.series) {
      const badge = marker.illustrated && marker.format === 0 && style.series === 1;
      style.example = /^例(?:题)?$/.test(marker.prefix) || (badge && marker.font !== undefined);
      style.topic = badge && marker.font === undefined;
    }
  }
  const paper = paperSettings(data, after, until);
  return { table: largest, paper, boundary, details: paragraphDetails(data, end, start) };
}

// In the older style table the paragraph role is the last optional
// field. A numbered exercise can additionally refer to a numbering series.
function earlyStyles(data: Binary, until: number) {
  let largest = new Map<number, Style>();
  for (let start = 20; start + 10 < until; start++) {
    if ((data.byte(start + 7) & 0xfc) !== 0xe4 || !(data.byte(start + 6) & 1)) continue;
    const count = data.word(start), last = data.word(start + 2);
    if (count <= largest.size || count > last + 1 || last > 4096 || start + 4 + count * 5 > until) continue;
    const table = new Map<number, Style>();
    let p = start + 4;
    while (p + 5 <= until && table.size < count) {
      const key = data.word(p), flags = data.byte(p + 2);
      if (key > last || table.has(key) || !(flags & 1)) break;
      p += 5 + ((flags & 2) >> 1);
      for (let mask = 4; mask < 128; mask *= 2) if (flags & mask) p += 2;
      if (p + 3 > until) break;
      const role = flags & 128 ? data.byte(p++) : 0;
      const series = role & 128 ? data.word(p) : 0;
      if (role & 128) p += 2;
      table.set(key, { type: role & 15, series, example: false, pageBreak: false });
    }
    if (table.size === count && table.has(last) && p <= until) largest = table;
  }
  return largest;
}

function sectionStarts(data: Binary, pages: boolean) {
  const starts: number[] = [];
  for (let p = 20; p < data.byteLength - 32; p++) {
    if (data.firstSlides && pages) {
      if (data.word(p) === 0x2020 && data.word(p + 2) !== 0xffff && data.byte(p + 14) === 5 &&
          !(data.byte(p + 15) & ~16) && data.int(p + 16) > 0 && data.int(p + 16) <= 5000 &&
          data.byte(p + 20) >= 8 && data.byte(p + 20) <= 15 && data.byte(p + 21) >= 0x30 && data.byte(p + 21) <= 0x3a) starts.push(p);
    } else if (pages) {
      if (data.word(p - 4) === 0x2011 && data.word(p - 2) >= 1 && data.word(p - 2) <= 64 && isCanvas(data, p)) starts.push(p);
    } else if (data.word(p) === 0x380) {
      const cells = data.int(p + 2), columns = data.word(p + 6), rows = data.word(p + 8);
      if (cells > 0 && cells <= 10000 && columns > 0 && columns <= 100 && rows > 0 && cells <= columns * rows
        && (columns === 1 ? cells === rows && data.word(p + 10) === 0 : data.word(p + 10) === 16)) starts.push(p);
    }
    if (starts.length > 5000) throw new RangeError();
  }
  return starts;
}

function separatePrintedOptions(inlines: WordInline[], mathRuns: WordPrintMathRun[]) {
  const text = inlines.map(item => item.kind === "text" ? item.text : "\ufffc").join("");
  const opening = text.match(/^\s*([A-G])[.．、]\s/);
  if (!opening) return;
  const next = String.fromCharCode(opening[1].charCodeAt(0) + 1);
  const match = new RegExp("[\\u3400-\\u9fff]" + next + "[.．、]\\s").exec(text);
  if (!match) return;
  let offset = match.index + 1;
  for (const [index, item] of inlines.entries()) {
    if (item.kind === "text" && offset <= item.text.length) {
      item.text = item.text.slice(0, offset) + "　" + item.text.slice(offset);
      for (const run of mathRuns) if (run.inline === index) {
        if (run.start >= offset) run.start++;
        if (run.end > offset) run.end++;
      }
      return;
    }
    offset -= item.kind === "text" ? item.text.length : 1;
  }
}

function readDocument(data: Binary): WordDocument {
  let pages = data.firstSlides || data.word(13) === 2;
  let starts = sectionStarts(data, pages);
  if (!starts.length && !data.firstSlides) {
    pages = !pages;
    starts = sectionStarts(data, pages);
  }
  if (!starts.length) throw new RangeError();
  const legacy = data.firstSlides ? slideLayout(data, starts, sectionStarts(data, false)) : undefined;
  const { table, paper, details, boundary: fontBoundary } = pages ? { table: new Map<number, Style>(), paper: undefined } : styles(data, starts[0]);
  const images = pictures(data, starts[0]);
  const theme = drawingTheme(data, starts[0]);
  const sheetStyles = characterStyles(data, fontBoundary || starts[0]);
  const { runs, fonts: faces, palettes } = sheetStyles;
  const styled = !!fontBoundary && data.byte(8) >= 0x32;
  const fonts = styled ? runs : new Map<number, TextStyle>();
  const defaults = { theme, fonts: faces, palette: palettes.get(0) ?? (palettes.size === 1 ? palettes.values().next().value : undefined) ?? [] };
  const masters = paper?.length ? sectionMasters(data, paper, starts, palettes, defaults) : undefined;
  let drawingStyles = defaults;
  const dimensions = { width: data.word(data.byteLength - 48) * 40, height: data.word(data.byteLength - 46) * 40 };
  const backgrounds = pages && !data.firstSlides ? masterLayers(data, starts[0]) : [];
  const sheet = pages && !backgrounds.length && data.int(data.byteLength - 56) === 0x240014 && dimensions.width >= 4000 && dimensions.height >= 4000 ? dimensions : undefined;
  const frame = sheet && paperSettings(data, 20, starts[0]).find(m =>
    Math.abs(m.page.width - sheet.width * paperScale) < 1 && Math.abs(m.page.height - sheet.height * paperScale) < 1);
  const canvasSize = sheet && frame ? { ...sheet, left: frame.page.left / paperScale, top: frame.page.top / paperScale } : sheet;
  const blocks: WordBlock[] = [], assets: WordAsset[] = [];
  const warnings = new Set<string>();
  const headings: string[] = [];
  const levels: number[] = [];
  const numbers = new Map<number, number>();
  let sectionNumber = 0, guide = false, topic = false;
  let totalBytes = 0, previousType = 0;
  let pendingChoice: { mark: Extract<WordInline, { kind: "text" }>; answer: string } | undefined;
  const flushChoice = () => {
    if (!pendingChoice) return;
    const { mark, answer } = pendingChoice;
    pendingChoice = undefined;
    // Keep punctuation or a continuation following the inline choice field.
    mark.text = mark.text.replace("（" + answer + "）", "（　　）");
    add({ ...paragraph(""), styleId: "ee-answer", marker: "【答案】", markerStyle: { bold: true },
      inlines: [{ kind: "text", text: answer, style: {} }] });
  };
  const add = (block: WordBlock) => {
    if (blocks.length >= 50_000) throw new RangeError();
    // A chapter break replaces the preceding paragraph gap. Otherwise the
    // gap alone can spill onto a blank page before the next chapter.
    const previous = blocks.at(-1);
    if (block.kind === "paragraph" && block.pageBreakBefore && previous?.kind === "paragraph") previous.style.after = 0;
    block.id = "ee-" + (blocks.length + 1);
    blocks.push(block);
  };
  const figure = (start: number, end: number, background?: Layer, thumbnails?: Map<number, Thumbnail>): WordInline[] => {
    const drawing = draw(data, start, end, images, drawingStyles, canvasSize, background, thumbnails);
    const result: WordInline[] = [];
    if (!pages && drawing?.glyph && !drawing.incomplete) return [{ kind: "text", text: drawing.glyph, style: {} }];
    if (drawing) {
      const { asset, width, height } = drawing;
      if ((totalBytes += asset.bytes.length) > 64 * 1024 * 1024) throw new RangeError();
      result.push({ kind: "image", asset: assets.push(asset) - 1, width, height, alt: pages ? "EE 图形页" : "EE 插图" });
    }
    if (!drawing || drawing.incomplete) {
      warnings.add("部分 EE 图形无法完整显示，请核对标记处。");
      result.push({ kind: "text", text: "[待核对]（图形" + (drawing ? "可能不完整" : "未显示") + "）", style: {} });
    }
    return result;
  };

  if (legacy) {
    const thumbnails = new Map<number, Thumbnail>();
    for (const item of legacy.items) {
      if ("text" in item) {
        add({ ...paragraph(""), styleId: "ee-prose", inlines: [{ kind: "text", text: item.text, style: {} }] });
        continue;
      }
      const inlines = figure(item.start, item.end);
      const image = inlines.find(inline => inline.kind === "image");
      if (item.frame && item.resume && image) thumbnails.set(item.frame, { resume: item.resume, asset: assets[image.asset] });
      add({ ...paragraph(""), inlines, styleId: "ee-page", style: { align: "center" }, pageBreakBefore: blocks.length > 0 });
    }
    if (legacy.overview) {
      const inlines = figure(legacy.overview.start, legacy.overview.end, undefined, thumbnails);
      blocks.unshift({ ...paragraph("ee-overview"), inlines, styleId: "ee-page", style: { align: "center" } });
      const first = blocks[1];
      if (first?.kind === "paragraph") first.pageBreakBefore = true;
    }
  }
  const sections = legacy ? [] : starts;
  const offsets: number[] = [];
  const hasMasters = !!paper?.length && !pages;
  const spaces = hasMasters && fontBoundary ? answerSpaces(data, fontBoundary) : undefined;
  for (const [index, start] of sections.entries()) {
    drawingStyles = masters?.[index]?.styles ?? defaults;
    const limit = sections[index + 1] ?? data.byteLength - 8;
    const before = blocks.length;
    offsets.push(before);
    let blankLines = 0, blankHeight = 0, answerLines = 0, answerHeight = 0;
    if (pages) {
      const block = paragraph("");
      const background = backgrounds.find(layer => data.word(layer.start - 4) === data.word(start - 16));
      block.inlines = figure(start, limit, background);
      block.styleId = "ee-page";
      block.style.align = "center"; block.pageBreakBefore = index > 0;
      add(block);
      continue;
    }
    // The document body is a grid. Single-column cells carry consecutive text
    // streams, multi-column forms use the same spans as an embedded table.
    if (data.word(start + 6) > 1) {
      add(readTable(data, start, "ee-" + (blocks.length + 1), figure, limit).table);
      continue;
    }
    let cell = start + 10;
    let companion = false;
    for (let part = 0; part < data.int(start + 2); part++) {
      const count = data.int(cell + 2);
      if (count <= 0 || count > 50_000) throw new RangeError();
      let p = cell + 6;
      for (let row = 0; row < count; row++) {
        const printFont = hasMasters ? drawingStyles.fonts.get(data.word(p)) : undefined;
        const line = readLine(data, p);
        let run = p + 6 + line.text.length * 2, remaining = 0;
        p = line.end;
        const block = paragraph(""), floating: WordInline[] = [];
        let anchor: { x: number; y: number; horizontal: number } | undefined;
        const optionStarts: number[] = [];
        const mathRuns: WordPrintMathRun[] = [];
        const math = styled && hasMasters ? sheetStyles.math : undefined;
        const choices: { index: number; answer: string }[] = [];
        const text = (value: string, style?: TextStyle) => {
          if (!value) return;
          const last = block.inlines.at(-1);
          if (last?.kind === "text" && (last.style === style || (!style && !Object.keys(last.style).length))) last.text += value;
          else block.inlines.push({ kind: "text", text: value, style: style ?? {} });
        };
        const writeRun = (value: string) => {
          if (!fonts.size && !math?.size) return text(value);
          // Character counts skip embedded objects, so a single run can
          // continue on the other side of an equation or illustration.
          for (let offset = 0; offset < value.length;) {
            if (data.tabReferences && (value[offset] === "\t" || value[offset] === "\n")) {
              text(value[offset++]);
              continue;
            }
            if (!remaining) {
              remaining = data.word(run);
              run += 4;
            }
            let n = Math.min(remaining, value.length - offset);
            if (data.tabReferences) {
              for (let j = 1; j < n; j++) if (value[offset + j] === "\n" || value[offset + j] === "\t") { n = j; break; }
            }
            const key = data.word(run - 2);
            text(value.slice(offset, offset + n), fonts.get(key));
            // Math and prose can share the same direct style. Keep their
            // boundaries for printing without splitting editable runs.
            if (math?.has(key)) {
              const inline = block.inlines.length - 1, item = block.inlines[inline];
              if (item.kind === "text") {
                const end = item.text.length, last = mathRuns.at(-1);
                const face = math.get(key);
                if (last?.inline === inline && last.end === end - n && last.face === face && !last.blank) last.end = end;
                else mathRuns.push({ inline, start: end - n, end, face });
              }
            }
            remaining -= n;
            offset += n;
          }
        };
        // Each line ends with the paragraph style, spacing and an optional question reference.
        // Only search for a boundary when skipping a drawing or an unknown inline record.
        const boundary = (from: number, afterGrid = false) => {
          for (let q = from; q + 13 <= limit && q - from <= (afterGrid ? 65536 : 8 * 1024 * 1024); q++) {
            if (data.word(q) === 0x3908 && data.word(q + 6) === 0xffff && [0xa004, 0xa008].includes(data.word(q + 8))) {
              const end = frameEnd(data, q + 10, Math.min(from + 8 * 1024 * 1024, limit));
              if (end) { q = end - 1; continue; }
            }
            const spacing = data.word(q + 2);
            const fixedSpacing = spacing === 0 && data.word(q + 4) > 0x8000 && table.has(data.word(q));
            if (afterGrid ? data.word(q - 2) !== 0xffff : spacing !== 50 && !fixedSpacing && !(data.byte(8) === 0x2e && !data.word(q) && !spacing && !data.word(q + 4))) continue;
            if (data.word(q + 4) > 65000 || data.word(q) > 4096) continue;
            if (data.trailerLength === 10 && data.word(q + 6) !== 0xffff) continue;
            if (data.trailerLength === 11 && data.int(q + 6) !== 0 && data.int(q + 6) !== 0x8000) continue;
            if (data.trailerLength === 11 && ![0, 2].includes(data.byte(q + 10))) continue;
            if (table.size > 1 && !table.has(data.word(q))) continue;
            const next = data.paragraphEnd(q);
            if (row + 1 === count) {
              if (data.word(next) === 0xffff) return q;
            } else if (next + 6 <= limit && data.word(next) <= 4096) {
              try {
                const line = readLine(data, next);
                if (line.end + 10 > limit) continue;
                if (!line.text && (!spacing && !fixedSpacing || data.word(line.end) > 4096 || data.word(line.end + 2) > 1000)) continue;
                return q;
              } catch { /* Still inside the object. */ }
            }
          }
          throw new RangeError();
        };
        const chunks = line.text.split(/([\x05\x06\x08])/);
        let tabsInTrailer = false, drawingTrailer: number | undefined;
        let skipped = false, option = 0;
        for (let i = 0; i < chunks.length; i++) {
          if (i % 2 === 0) {
            writeRun(chunks[i].replaceAll("⎳", "∥"));
            if (!tabsInTrailer) p += data.controlBytes(chunks[i]);
            continue;
          }
          if (skipped) { text("[待核对]"); continue; }
          const type = data.word(p);
          if (chunks[i] === "\x06") {
            if (block.inlines.length) add({ ...block, inlines: block.inlines.splice(0) });
            mathRuns.length = 0;
            const grid = readTable(data, p, "ee-" + (blocks.length + 1), figure, limit);
            if (companion) grid.table.preserveAsTable = true;
            add(grid.table);
            previousType = 0;
            if (i + 2 === chunks.length) {
              p = boundary(grid.end, true);
              tabsInTrailer = true;
            } else {
              p = grid.end;
              while (p + 10 < limit && p - grid.end < 65536 && data.int(p - 2) !== 0x50ffff) p++;
              if (p + 10 >= limit || data.int(p - 2) !== 0x50ffff) throw new RangeError();
            }
          } else if (type === 0x27 && (data.word(p + 4) === 0x8000 || (data.byte(8) === 0x2a && !data.word(p + 4))) && option < 26) {
            const label = (option ? "　" : "") + String.fromCharCode(65 + option++) + "．";
            if (data.tabReferences && !data.word(p + 4)) text(label);
            else {
              optionStarts.push(block.inlines.length);
              block.inlines.push({ kind: "text", text: label, style: {} });
            }
            p += 6;
          } else if (type === 0x40 || type === 0x81) {
            const canvas = p + (type === 0x40 ? 6 : 10);
            if (!isCanvas(data, canvas)) throw new RangeError();
            const following = (chunks.length - i - 2) / 2;
            const trailer: number = drawingTrailer ??= boundary(canvas + 32);
            let adjacent = following > 0 && chunks[i + 2] !== "\x06" ? nextDrawing(data, canvas + 32, trailer) : undefined;
            if (chunks[i + 2] === "\x06") {
              for (let q = canvas + 32; q + 16 < trailer; q++) {
                if (data.word(q) !== 0x50) continue;
                const cells = data.int(q + 2), columns = data.word(q + 6), rows = data.word(q + 8);
                if (cells > 0 && cells <= columns * rows && columns * rows <= 10_000 && columns <= 100
                  && data.int(q + 12) > 0 && data.int(q + 12) <= 100) {
                  adjacent = q;
                  break;
                }
              }
            }
            // An option marker is stored before each illustration, including
            // those after the first one on the same line.
            p = adjacent && data.word(adjacent - 6) === 0x27 && data.word(adjacent - 2) === 0x8000
              ? adjacent - 6 : adjacent ? adjacent - data.controlBytes(chunks[i + 1]) : trailer;
            tabsInTrailer = !adjacent;
            // A floating drawing ends in a transform. Subsequent scripts and fractions
            // still belong to the text. Accept a suffix only if it consumes every object.
            if (!adjacent && following > 0 && following <= 512) {
              let attempts = 0;
              for (let candidate = trailer - 6; candidate >= canvas + 32 && attempts < 512; candidate--) {
                const record = data.word(candidate);
                if (record < 0x10 || record > 0x30) continue;
                attempts++;
                try {
                  let q = candidate;
                  for (let n = 0; n < following; n++) {
                    q = data.word(q) === 0x27 && !data.word(q + 4) ? q + 6 : readEquation(data, q).end;
                    q += data.controlBytes(chunks[i + 3 + n * 2]);
                  }
                  if (q === trailer) {
                    p = candidate - data.controlBytes(chunks[i + 1]);
                    tabsInTrailer = false;
                    break;
                  }
                } catch { /* Still inside the drawing. */ }
              }
            }
            if (type === 0x81 && hasMasters) {
              anchor = { x: data.int(canvas - 8), y: data.int(canvas - 4), horizontal: data.byte(canvas + 20) & 15 };
            }
            const result = figure(canvas, p);
            if (result.length === 1 && result[0].kind === "text" && Array.from(result[0].text).length === 1) text(result[0].text);
            else (type === 0x81 ? floating : block.inlines).push(...result);
          } else {
            try {
              const eq = readEquation(data, p);
              if (eq.choice) choices.push({ index: block.inlines.length, answer: eq.choice });
              appendEquation(block.inlines, eq);
              if (hasMasters && eq.blank) {
                const ink = sheetStyles.inks.get(eq.blank.font), item = block.inlines.at(-1);
                const color = ink !== undefined ? printColor(ink, drawingStyles) : drawingStyles.fonts.get(eq.blank.font)?.color;
                if (item?.kind === "text") mathRuns.push({ inline: block.inlines.length - 1, start: 0, end: item.text.length, blank: { color } });
              }
              if (eq.review) warnings.add(eq.review);
              p = eq.end;
            } catch {
              text("[待核对]（对象未显示）");
              warnings.add("有 EE 公式或对象未能读取，请核对标记处。");
              skipped = true; p = boundary(p); tabsInTrailer = true;
            }
          }
        }
        const style = table.get(data.word(p));
        const size = printFont?.size ?? defaultTextSize, leading = data.signedWord(p + 2);
        const metrics = hasMasters ? paragraphMetrics(size, data.signedWord(p + 4), style?.indents, leading) : undefined;
        if (metrics && style?.tabs && line.text.includes("\t")) metrics.tabStops = details?.tabs.get(style.tabs);
        const trailer = p;
        p = data.paragraphEnd(p);
        if (p > limit) throw new RangeError();
        if (style?.type === 8 && style.series) {
          answerLines = spaces?.size && p === trailer + 13 ? spaces.get(data.word(trailer + 11)) ?? 0 : 0;
        }
        const plain = line.text.replace(/[\x05\x06\x08]/g, "").trim();
        if (!plain && !floating.length && !block.inlines.some(node => node.kind !== "text" || node.text.trim())) {
          blankLines++;
          if (metrics) {
            const lines = style?.type === 11 ? Math.max(1, answerLines) : 1;
            blankHeight += lines * (metrics.linePixels ?? 0) + (metrics.before ?? 0) + (metrics.after ?? 0);
            if (style?.type === 11 && answerLines) {
              answerHeight = lines * (metrics.linePixels ?? 0);
              answerLines = 0;
            }
          }
          continue;
        }
        if (hasMasters) block.print = { blankLines, blankHeight, answerHeight, metrics, font: printFont, frame: style?.frame,
          mathRuns: mathRuns.length ? mathRuns : undefined, leading: paragraphLength(size, leading),
          role: style?.type ?? 0, illustrated: style?.illustrated, edge: style?.edge };
        const box = style?.frame && details?.frames.get(style.frame);
        if (block.print && box) {
          const { fill, ink, ...pen } = box;
          block.print.box = { ...pen, color: ink === undefined ? undefined : printColor(ink, drawingStyles),
            fill: fill === undefined ? undefined : printColor(fill, drawingStyles) };
        }
        blankLines = 0; blankHeight = 0; answerHeight = 0;
        block.style = { lineHeight: 1.55, after: 6 };
        block.textStyle = { size: 16 };
        block.pageBreakBefore = !!blocks.length && (blocks.length === before || !!style?.pageBreak);
        // Companion answer sheets in a multipart original reuse the numbered
        // exercise styles. Their prompts must not extend the main question series.
        if (index && data.byte(8) === 0x2a && style?.type === 6 && /^(?:答卷纸|答题纸|答题卡|参考答案|答案)$/.test(plain)) companion = true;
        let type = companion && style && style.type >= 8 ? 0 : style?.type ?? 0;
        if (style?.centered) block.style.align = "center";
        // Parallel heading styles have the same outline level in the low
        // nibble. A year or a new paper in a collection can use either set.
        if (type === 0x11 || type === 0x12) type &= 15;
        const title = type >= 1 && type <= 6;
        if (title) {
          topic = false;
          if (type === 1) guide = /教程|使用手册|操作指南|入门/.test(plain);
          if (type <= 2) sectionNumber = 0;
          if (type <= 2 && style?.centered && /(?:考试|试卷|高考|联考|调研|真题)/.test(plain) && !/参考答案|评分/.test(plain)) numbers.clear();
        }
        // Illustrated topic badges in a guide introduce sections of prose.
        // Keep native options and explicitly numbered exercises independent.
        if (type === 8 && style?.series) topic = guide && !!style.topic;
        if (topic && type === 8 && style?.series) {
          type = 3;
          const n = (numbers.get(style.series) ?? 0) + 1;
          numbers.set(style.series, n);
          block.marker = n + "．";
        } else if (topic && (type === 8 || type === 9 || type === 10)) type = 0;
        if (style?.ordinal && (type === 16 || type === 6)) {
          if (type === 16) type = 6;
          sectionNumber++;
          if (!/^[一二三四五六七八九十]+、/.test(plain)) {
            block.marker = chineseOrdinal(sectionNumber) + "、";
            block.markerFollow = "nothing";
          }
        }
        if (style && (type === 0 || type > 12)) block.styleId = "ee-prose";
        if (type === 8) {
          block.styleId = style?.series ? "ee-question" : "ee-continuation";
          // A font change can split the option letter from its punctuation.
          // Locate the printed separator in the combined run, then insert only
          // the missing space, keeping each styled piece intact.
          if (!style?.series && !optionStarts.length) separatePrintedOptions(block.inlines, mathRuns);
        }
        if (type === 9) block.styleId = "ee-answer";
        if (type === 10) block.styleId = "ee-analysis";
        if (/\t\d+$/.test(plain)) headings.push(plain.split("\t")[0]);
        if (type >= 1 && type <= 6) {
          block.heading = type;
          block.textStyle = { size: type === 1 ? 24 : type === 6 ? 16 : 19, bold: true };
          block.style.keepNext = true;
          const numbered = headings.find(h => h.endsWith(plain));
          levels[type] = (levels[type] ?? 0) + 1;
          levels.length = type + 1;
          if (block.print && style?.numbering) {
            const { format, prefix, suffix } = style.numbering;
            const ordinal = format === 4 ? chineseOrdinal(levels[type]) : format === 0 ? String(levels[type]) : "";
            if (ordinal || prefix || suffix) block.print.label = prefix + ordinal + suffix;
          }
          if (plain && numbered && numbered !== plain) block.marker = numbered.slice(0, -plain.length).trim();
        } else if (type === 8 && style?.series) {
          const n = (numbers.get(style.series) ?? 0) + 1;
          numbers.set(style.series, n);
          block.marker = style.example ? "例" + n : n + "．";
          if (block.print && style.numbering?.format === 0) {
            block.print.label = style.numbering.prefix + n + style.numbering.suffix;
          }
          block.markerStyle = { bold: true };
        } else if ((type === 10 || type === 9) && previousType !== type && !/^【(答案|解析|解答|详解|参考答案)】/.test(plain)) {
          block.marker = type === 10 ? "【解析】" : "【答案】";
          block.markerStyle = { bold: true };
        }
        previousType = type;
        if (block.inlines.length === 1 && block.inlines[0].kind === "image") {
          block.style.align = "center";
          block.style.keepNext = block.inlines[0].height! < 80;
        }
        if (type === 9) pendingChoice = undefined;
        if (block.styleId !== "ee-continuation") flushChoice();
        if (type === 8 && choices.length === 1) {
          const { index, answer } = choices[0];
          const mark = block.inlines[index];
          if (mark?.kind === "text") pendingChoice = { mark, answer };
        }
        if (optionStarts.length >= 2 && optionStarts[0] === 0 && !block.marker && !line.text.includes("\x06")) {
          block.optionStarts = optionStarts;
        }
        if (block.inlines.length) add(block);
        // A drawing anchored to a section title or note belongs to that prose,
        // even when laid out below it. It must not resume the preceding answer.
        if (floating.length) add({
          ...paragraph(""), inlines: floating, ...(anchor ? { print: { anchor, blankLines: 0, role: 0 } } : {}), style: { align: "center", after: 6 },
          ...(block.styleId === "ee-prose" ? { styleId: block.styleId } : {})
        });
      }
      flushChoice();
      if (data.word(p) !== 0xffff) throw new RangeError();
      if (part + 1 < data.int(start + 2)) {
        const grid = p + (data.byte(8) <= 0x30 ? 4 : 5);
        if (data.word(grid) !== 0 || data.word(grid + 2) !== part || data.word(grid + 4) !== 1 || data.word(grid + 6) !== part + 1) throw new RangeError();
        cell = grid + 13;
      }
    }
  }
  // A form or template can consist entirely of master pages. A short title
  // illustration in the first paragraph is common on otherwise empty forms.
  if (!pages && (!blocks.length || (blocks.length === 1 && blocks[0].kind !== "table" &&
    blocks[0].inlines.every(item => item.kind === "image" || item.kind === "text" && item.text.startsWith("[待核对]"))))) {
    const layers = masterLayers(data, starts[0]);
    if (!blocks.length && masters) {
      const centered = new Set([...table].flatMap(([key, style]) => style.centered ? [key] : []));
      const forms = formSections(data, masters, layers, images, assets, totalBytes, data.word(starts[0] - 71) || 1, centered);
      if (forms) {
        warnings.add("EE 图形页按原稿纸张显示，字体和图形位置可能与原稿不同。");
        return { format: "wsd", sections: forms, assets, warnings: [...warnings] };
      }
    }
    for (const [index, { start, end }] of layers.entries()) {
      const inlines = figure(start, end);
      if (inlines.some(item => item.kind === "image")) {
        add({ ...paragraph(""), inlines, styleId: "ee-page", style: { align: "center" }, pageBreakBefore: index > 0 });
      }
    }
  }
  if (!blocks.length || !blocks.some(block => block.kind === "table" || block.inlines.some(i => i.kind !== "text" || !i.text.startsWith("[待核对]")))) throw new RangeError();
  if (masters && !blocks.some(b => b.kind === "paragraph" && b.styleId === "ee-page")) {
    const printed = textSections(data, masters, starts, offsets, blocks, images, assets, totalBytes);
    if (printed) {
      decorateSections(data, printed.sections, assets, sheetStyles, fontBoundary ?? 0, defaults, images, printed.masters);
      warnings.add("EE 原稿的字体、分页和插图位置可能与原稿不同。");
      return { format: "wsd", sections: printed.sections, assets, warnings: [...warnings] };
    }
  }
  warnings.add("EE 原稿按内容重新排版，页眉、页脚、装饰和图形位置可能与原稿不同。");
  const page = paper?.length === 1 ? paper[0].page : defaultPage();
  if (sheet) {
    const scale = Math.min(600 / sheet.width, 780 / sheet.height);
    Object.assign(page, { width: Math.round(sheet.width * scale), height: Math.round(sheet.height * scale), left: 0, right: 0, top: 0, bottom: 0 });
  }
  const fallbackSections = [{ blocks, page, header: [], footer: [] }];
  if (hasMasters && fontBoundary) decorateSections(data, fallbackSections, assets, sheetStyles, fontBoundary, defaults, images);
  return { format: "wsd", sections: fallbackSections, assets, warnings: [...warnings] };
}

export function parseWsd(bytes: Uint8Array): WordDocument {
  if (bytes.length > 64 * 1024 * 1024) throw new Error("目前支持 64 MB 以内的 EE 原稿。");
  const data = new Binary(bytes);
  if (bytes.length < 64 || bytes[0] !== 0 || String.fromCharCode(...bytes.subarray(1, 8)) !== "WSTUDIO"
    || (data.firstSlides ? data.word(13) !== 0 : ![1, 2].includes(data.word(13)))) throw new Error(invalid);
  if (data.word(11) === 1 && (data.firstSlides || data.int(8) === 0x01080318 || [0x2a, 0x2d].includes(bytes[8]))) {
    // Early releases end at the paper settings, with an optional empty extension.
    const tail = bytes.length - (data.int(bytes.length - 4) === 0 ? 12 : 8);
    if (data.int(tail) !== 0x2300b7 || data.int(tail + 4) !== 0xb7006e) throw new Error(invalid);
  } else if (data.word(11) !== 2 || bytes[8] < 0x2e || bytes[8] > 0x37
    || data.int(bytes.length - 8) !== bytes.length || data.int(bytes.length - 4) !== -1) throw new Error(invalid);
  try { return readDocument(data); } catch { throw new Error(invalid); }
}
