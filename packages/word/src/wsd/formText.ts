import { nextTabStop } from "../tabs";
import { rowRule, ruledLine, emptyLinePitch, type RowRule } from "./rowRules";
import { QuestionLayout } from "./choices";
import { labelLine, type LabelPicture } from "./formulaLabels";
import type { DrawingStyles } from "./drawing";
import type { ParagraphStyle, TextStyle, WordInline } from "../model";
import { type Binary, escapeXml, readBoxHeader } from "./binary";
import { defaultTextSize, paperScale, paragraphMetrics, printTabs } from "./metrics";

export interface FrameRow {
  rule?: RowRule;
  spaceOnly?: boolean;
  align?: ParagraphStyle["align"];
  tabStops?: ParagraphStyle["tabStops"];
  tabs?: ReturnType<typeof printTabs>;
  text: string;
  font: number;
  /** Start of the character runs for plain text, followed by the paragraph record. */
  runs?: number;
  trailer: number;
}

/** Read just one text-box reference. The holder's prompt and the
 * segment's printed content are separate, independently optional keys. */
export function readFrame(data: Binary, at: number, limit: number, styles: DrawingStyles, picture: (start: number) => LabelPicture) {
  const { fonts } = styles;
  const rows: (FrameRow & { inlines: WordInline[]; options: number[] })[] = [];
  const pictures: LabelPicture[] = [];
  if (at + 2 > limit) throw new RangeError();
  let p = at + 2;
  let inset: [number, number] = [0, 0];
  if (data.word(at) === 7) {
    const { count, start } = readBoxHeader(data, p);
    if (count < 0 || count > 1000) throw new RangeError();
    p = start;
    const questions = new QuestionLayout(data.int(8));
    for (let row = 0; row < count; row++) {
      const font = data.word(p), line = labelLine(data, p, limit, styles, pictures, picture);
      const runs = !/[\x04-\x08]/.test(line.text) && !data.controlBytes(line.text) ? p + 6 + 2 * line.text.length : undefined;
      p = line.end;
      const text = line.inlines.map(part => part.kind === "text" ? part.text : part.kind === "page-number" ? "□" : "\ufffc").join("");
      const style = styles.paragraphs?.get(data.paragraphStyle(p));
      const visibility = questions.visibility(style, styles, !!line.options.length);
      if (visibility !== "omit") rows.push({ text, font, runs, rule: rowRule(styles, style?.frame), trailer: p, align: style?.align,
        tabs: line.tabs, tabStops: style?.tabs !== undefined ? styles.tabStops?.get(style.tabs) : undefined, inlines: line.inlines, options: line.options,
        spaceOnly: visibility === "reserve" });
      p = data.paragraphEnd(p);
      if (p > limit) throw new RangeError();
    }
    p = data.paragraphBoxEnd(p) + 5;
    if (p > limit) throw new RangeError();
    // Text placeholders can carry an additional paragraph model list.
    // The models are formatting records, not more visible rows.
    inset = [data.word(p - 4), data.word(p - 2)];
    const modelList = !!(data.byte(p - 5) & 128);
    if (modelList && data.int(8) < 0x0109082b) {
      // Older models have parallel lists of font and paragraph keys.
      p += 1 + data.byte(p) * 4;
    } else if (modelList) {
      const models = data.int(p + 2);
      if (models < 0 || models > 1000) throw new RangeError();
      p += 6;
      for (let i = 0; i < models; i++) {
        const line = labelLine(data, p, limit, styles, [], picture);
        p = data.paragraphModelEnd(line.end);
        if (p > limit) throw new RangeError();
      }
      p = data.lineBoxEnd(p);
    }
  }
  if (p > limit) throw new RangeError();
  const rich = rows.some(r => r.spaceOnly || r.runs === undefined || r.tabs || r.tabStops?.length || r.options.length ||
    (r.text.includes("\t") && styles.paragraphs?.get(data.paragraphStyle(r.trailer))?.columns) ||
    r.inlines.some(i => i.kind === "image" || i.kind === "math" || (i.kind === "text" && i.printFrame)))
    ? rows.map(({ inlines, options, font, trailer, spaceOnly, tabs, tabStops, rule }) => {
      const style = styles.paragraphs?.get(data.paragraphStyle(trailer));
      return { inlines, options, spaceOnly, rule, tabs, tabStops, font: fonts.get(font) ?? {}, align: style?.align, columns: style?.columns,
        leading: data.signedWord(trailer + 2), pitch: data.paragraphPitch(trailer) };
    }) : undefined;
  return { rows, end: p, rich, pictures, inset };
}

/** The two inset values apply on both sides. The text area can grow
 * past the saved lower and right edges when even one glyph won't fit. */
export function textArea([x, y]: [number, number], [x2, y2]: [number, number], [dx, dy]: [number, number]) {
  const left = Math.min(x, x2) + dx, top = Math.min(y, y2) + dy;
  const start: [number, number] = [left, top];
  const end: [number, number] = [Math.max(left + 1, Math.max(x, x2) - dx), Math.max(top + 1, Math.max(y, y2) - dy)];
  return { start, end };
}

interface Span {
  x: number;
  width: number;
  text: string;
  size: number;
  style: TextStyle;
}
interface Line {
  rule?: RowRule;
  spans: Span[];
  width: number;
  height: number;
  align: number;
}

function advance(c: string) {
  if (c === " ") return .25;
  if (/[.,:;!ilI'|]/.test(c)) return .3;
  if (/[A-Z]/.test(c)) return .68;
  return c.charCodeAt(0) < 128 ? .5 : 1;
}

function paint(span: Span, x: number, y: number) {
  const { style, text, width, size } = span;
  if (!text.trim()) return "";
  const family = style.font === "黑体" || style.font === "微软雅黑" ? "sans-serif"
    : style.font === "楷体" ? "KaiTi, Kaiti SC, serif" : "SimSun, Songti SC, serif";
  const latin = style.latinFont === "Times New Roman" || style.font === "Times New Roman" ? "Times New Roman, " : "";
  const weight = style.bold ? ' font-weight="bold"' : "";
  const italic = style.italic ? ' font-style="italic"' : "";
  const underline = style.underline ? ' text-decoration="underline"' : "";
  return `<text x="${x}" y="${y}" dominant-baseline="central" font-family="${latin}${family}" font-size="${size}" fill="${style.color ?? "#000000"}"${weight}${italic}${underline} xml:space="preserve" textLength="${width}" lengthAdjust="spacingAndGlyphs">${escapeXml(text)}</text>`;
}

/** Layout in paper units. Explicit run positions keep tab gaps open for
 * separately drawn marks, even when local fallback fonts have other widths. */
export function formText(data: Binary, rows: FrameRow[], [x, y]: [number, number], [x2, y2]: [number, number],
  fonts: Map<number, TextStyle>, centered?: ReadonlySet<number>) {
  const width = Math.abs(x2 - x), height = Math.abs(y2 - y);
  if (!width || !height || !fonts.size || rows.reduce((n, r) => n + r.text.length, 0) > 4096) return;
  const left = Math.min(x, x2), top = Math.min(y, y2);
  const lines: Line[] = [];
  let vertical = false;
  for (const row of rows) {
    if (row.runs === undefined) return;
    const base = fonts.get(row.font);
    const em = (base?.size ?? defaultTextSize) / paperScale;
    const leading = data.signedWord(row.trailer + 2), pitch = data.paragraphPitch(row.trailer);
    const align = row.align === "right" ? 1 :
      row.align === "center" || centered?.has(data.paragraphStyle(row.trailer)) ? .5 : 0;
    let spans: Span[] = [], used = 0, largest = 0;
    const flush = () => {
      const size = (largest || em) * paperScale;
      const line = paragraphMetrics(size, pitch, undefined, leading).linePixels ?? size;
      const height = Math.max(size, line) / paperScale;
      lines.push({ spans, width: used, align, rule: row.rule,
        height: spans.length ? height : emptyLinePitch(em, height, leading, base?.font) });
      spans = []; used = largest = 0;
    };
    let offset = 0;
    for (let p = row.runs; p < row.trailer; p += 4) {
      const end = offset + data.word(p);
      const style = fonts.get(data.word(p + 2)) ?? base ?? {};
      const size = (style.size ?? defaultTextSize) / paperScale;
      for (const c of row.text.slice(offset, end)) {
        if (c === "\n") { flush(); continue; }
        if (c === "\t") {
          used = nextTabStop(used * paperScale, [], 3000 * paperScale).position / paperScale;
          continue;
        }
        const distance = advance(c) * size;
        // A narrow text box can grow down the page, one ideograph per line.
        const column = width < size * 1.8 && row.text.length > 1 && /\p{Script=Han}/u.test(c);
        if (column) vertical = true;
        const wrap = column || height >= size * 2 || rows.length > 1;
        if (used && wrap && used + distance > width && !/[，。！？、：；）】,.!?)”]/.test(c)) flush();
        let part = spans.at(-1);
        if (!part || part.style !== style || Math.abs(part.x + part.width - used) > .01) {
          part = { x: used, width: 0, text: "", size, style };
          spans.push(part);
        }
        part.width += distance;
        part.text += c;
        used += distance;
        largest = Math.max(largest, size);
      }
      offset = end;
    }
    flush();
  }
  let cursor = top;
  return lines.map(line => {
    const start = left + Math.max(0, width - line.width) * (vertical ? .5 : line.align);
    const middle = cursor + line.height / 2;
    cursor += line.height;
    return ruledLine(line.rule, left, width, cursor) + line.spans.map(span => paint(span, start + span.x, middle)).join("");
  }).join("");
}
