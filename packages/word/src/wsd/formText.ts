import type { TextStyle } from "../model";
import { type Binary, escapeXml } from "./binary";
import { defaultTextSize, paperScale, paragraphMetrics } from "./metrics";

export interface FrameRow {
  text: string;
  font: number;
  /** Start of the character runs for plain text, followed by the paragraph record. */
  runs?: number;
  trailer: number;
}

interface Span {
  x: number;
  width: number;
  text: string;
  size: number;
  style: TextStyle;
}
interface Line {
  spans: Span[];
  width: number;
  height: number;
  centered: boolean;
}

function advance(c: string) {
  if (c === " ") return .25;
  if (/[.,:;!ilI'|]/.test(c)) return .3;
  if (/[A-Z]/.test(c)) return .68;
  return c.charCodeAt(0) < 128 ? .5 : 1;
}

function paint(span: Span, x: number, y: number, scale: number) {
  const { style, text, width, size } = span;
  if (!text.trim()) return "";
  const family = style.font === "黑体" || style.font === "微软雅黑" ? "sans-serif"
    : style.font === "楷体" ? "KaiTi, Kaiti SC, serif" : "SimSun, Songti SC, serif";
  const latin = style.latinFont === "Times New Roman" || style.font === "Times New Roman" ? "Times New Roman, " : "";
  const weight = style.bold ? ' font-weight="bold"' : "";
  const italic = style.italic ? ' font-style="italic"' : "";
  const underline = style.underline ? ' text-decoration="underline"' : "";
  return `<text x="${x}" y="${y}" dominant-baseline="central" font-family="${latin}${family}" font-size="${size * scale}" fill="${style.color ?? "#000000"}"${weight}${italic}${underline} xml:space="preserve" textLength="${width * scale}" lengthAdjust="spacingAndGlyphs">${escapeXml(text)}</text>`;
}

/** Layout in paper units. Explicit run positions keep tab gaps open for
 * separately drawn marks, even when local fallback fonts have other widths. */
export function formText(data: Binary, rows: FrameRow[], [x, y]: [number, number], [x2, y2]: [number, number],
  fonts: Map<number, TextStyle>, centered: ReadonlySet<number>) {
  const width = Math.abs(x2 - x), height = Math.abs(y2 - y);
  if (!width || !height || !fonts.size || rows.reduce((n, r) => n + r.text.length, 0) > 4096) return;
  const left = Math.min(x, x2), top = Math.min(y, y2);
  const lines: Line[] = [];
  let vertical = false;
  for (const row of rows) {
    if (row.runs === undefined) return;
    const base = fonts.get(row.font);
    const em = (base?.size ?? defaultTextSize) / paperScale;
    const leading = data.signedWord(row.trailer + 2), pitch = data.signedWord(row.trailer + 4);
    const center = centered.has(data.word(row.trailer));
    let spans: Span[] = [], used = 0, largest = 0;
    const flush = () => {
      const size = (largest || em) * paperScale;
      const line = paragraphMetrics(size, pitch, undefined, leading).linePixels ?? size;
      lines.push({ spans, width: used, height: Math.max(size, line) / paperScale, centered: center });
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
          const tab = em * 2;
          used = (Math.floor(used / tab + .001) + 1) * tab;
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
  const blockHeight = lines.reduce((h, line) => h + line.height, 0);
  // The stored height of a single line is a minimum. Compact boxes
  // can be shorter than their text, especially next to fill-in fields.
  const scale = vertical || lines.length === 1 ? 1 : Math.min(1, height / blockHeight);
  let cursor = top + Math.max(0, height - blockHeight * scale) / 2;
  return lines.map(line => {
    const fit = Math.min(scale, width / Math.max(1, line.width));
    const start = left + (line.centered || vertical ? (width - line.width * fit) / 2 : 0);
    const middle = cursor + line.height * scale / 2;
    cursor += line.height * scale;
    return line.spans.map(span => paint(span, start + span.x * fit, middle, fit)).join("");
  }).join("");
}
