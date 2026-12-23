import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { OcrError, pngSize, type OcrBox, type OcrLayout, type OcrReference, type PageRecognizer } from "./ocrReference";

/** DeepSeek OCR's key; tests may bring their own fetch. */
export interface DeepSeekOcrConnection { apiKey: string; fetch?: typeof fetch }

const OCR_URL = "https://api.deepseek.com/v1/tools/ocr";
// The service gives up 180 s after the upload starts.
const REQUEST_TIMEOUT_MS = 190000;

// DeepSeek's block types under PaddleOCR-VL's names, so one transcript builder serves both.
const TYPES: Record<string, string> = {
  title: "doc_title", sub_title: "paragraph_title", image: "image", image_caption: "figure_title", table: "table",
  // A graph or chart is given its place and no words. Read as words, every one on a page was dropped as empty.
  chart: "image",
  header: "header", footer: "footer", page_number: "number", equation: "display_formula", formula: "display_formula",
  // Text in the side margin, such as a newspaper's vertical slogan strip.
  aside_text: "aside_text"
};
const BLOCK = /<｜ref｜>([^<]*)<｜\/ref｜><｜box｜>([^<]*)<｜\/box｜>/g;
/** An option letter printed alone, e.g. “A.” or “(B)”. */
const OPTION_LABEL = /^[（(]?[A-HＡ-Ｈ][)）]?[.．、]?$/;
const TALL_FORMULA = /\\(?:d?frac|sqrt|sum|int|begin|overset|underset|xrightarrow)/;

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
/** A character written by its number, as PaddleOCR-VL's own service writes "That&#x27;s"; an impossible one stays as it was. */
const numbered = (whole: string, code: number) => code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole;
/** Formulas in a recognized table cell, "$x < 5$ 且 $x > 0$", keep their comparison signs: only real tags outside them go. */
const MATH = /(\$\$[\s\S]*?\$\$|\$[^$]*\$)/;
const HTML_TAG = /<\/?(?:table|thead|tbody|tfoot|tr|td|th|caption|colgroup|col|p|div|span|font|center|b|strong|i|em|u|s|sub|sup)\b[^<>]*>/gi;
const plainText = (html: string) => html.split(MATH).map((part, index) => index % 2 ? part : part.replace(/<br\s*\/?>/gi, " ").replace(HTML_TAG, ""))
  .join("").replace(/&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi, (whole, name: string | undefined, decimal: string | undefined, hex: string | undefined) =>
    name ? entities[name.toLowerCase()] : numbered(whole, decimal ? Number(decimal) : parseInt(hex!, 16)));

/** Tables come as HTML; merged areas keep their text in the first cell and stay empty elsewhere. */
export function markdownTable(html: string): string {
  const grid: string[][] = [];
  [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].forEach((row, r) => {
    let column = 0;
    for (const cell of row[1].matchAll(/<t[dh]([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      const span = (name: string) => Math.max(1, Math.min(50, Number(cell[1].match(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, "i"))?.[1] ?? 1)));
      const text = plainText(cell[2]).replace(/\s+/g, " ").trim().replaceAll("|", "\\|");
      while ((grid[r] ??= [])[column] !== undefined) column++;
      const columns = span("colspan"), rows = span("rowspan");
      for (let dr = 0; dr < rows; dr++) for (let dc = 0; dc < columns; dc++) (grid[r + dr] ??= [])[column + dc] = dr || dc ? "" : text;
      column += columns;
    }
  });
  if (!grid.length) throw new OcrError("OCR 返回的表格无法读取。");
  const width = Math.max(...grid.map(row => row.length));
  const line = (row: string[] = []) => `| ${Array.from({ length: width }, (_, index) => row[index] ?? "").join(" | ")} |`;
  return [line(grid[0]), `| ${Array(width).fill("---").join(" | ")} |`, ...grid.slice(1).map(line)].join("\n");
}

/**
 * Blanks recognized inside a formula, as in `$a = \_\_\_\_ \text{m/s}^2$`, are written outside it like the model's own
 * transcripts. A display formula with a blank is a line to fill in: its parts become inline formulas around the blank.
 */
const BLANK = /\\underline\s*\{\s*\{?\s*(?:\\_|\\q?quad|\\[,;:! ]|~|\s)*\}?\s*\}|(?:\\_\s*)+/;
const balanced = (formula: string) => {
  let depth = 0;
  for (const brace of formula.match(/(?<!\\)[{}]/g) ?? []) if ((depth += brace === "{" ? 1 : -1) < 0) return false;
  return !depth && !/\\(?:begin|end|left|right)(?![a-zA-Z])/.test(formula);
};
const blanksOutsideMath = (text: string) => text.replace(/\$\$([\s\S]+?)\$\$|\$([^$]+)\$/g, (whole, display: string | undefined, inline: string | undefined) => {
  const parts = (display ?? inline ?? "").split(new RegExp(BLANK, "g"));
  // A blank inside a fraction or a group stays there: what is around it would not be a formula on its own.
  if (parts.length < 2 || !parts.every(balanced)) return whole;
  return parts.map(part => part.trim() ? `$${part.trim()}$` : "").join("______");
});

/**
 * A formula cut off by a blank to fill in, whose second dollar sign was left out ("$8 \\equiv \\_\\_\\_(mod8);"), ends
 * there. The blank may be read as a hundred underscores, which keep the line from being compared with another reading.
 */
const endedAtBlanks = (text: string) => text.split("\n").map(line => {
  const signs = line.includes("$$") ? [] : [...line.matchAll(/(?<!\\)\$/g)];
  if (signs.length % 2 === 0) return line;
  const open = signs[signs.length - 1].index!, blank = /(?:\\_\s*){2,}/.exec(line.slice(open));
  const formula = blank ? line.slice(open + 1, open + blank.index).trim() : "";
  return blank && formula && balanced(formula) ? `${line.slice(0, open)}$${formula}$______${line.slice(open + blank.index + blank[0].length)}` : line;
}).join("\n");

/** The text between the brace at `open` and the one that closes it, and where that ends. */
function braced(text: string, open: number): { body: string; end: number } | undefined {
  if (text[open] !== "{") return undefined;
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === "\\") { at++; continue; }
    depth += text[at] === "{" ? 1 : text[at] === "}" ? -1 : 0;
    if (!depth) return { body: text.slice(open + 1, at), end: at + 1 };
  }
  return undefined;
}

/**
 * A brace over or under a long sum, with how many terms it has ("共7个括号", "n个9"), is read as a fraction with the
 * count on one side. No fraction has such a count across from a sum cut short by dots.
 */
export function bracesForCounts(text: string): string {
  const count = /^\s*\\(?:text|textrm|mbox)\s*\{\s*共?\s*(?:\d+|[a-zA-Z]|[一二三四五六七八九十百千]+)\s*[个项对组][^{}]{0,8}\}\s*$/, dots = /\\[lc]?dots(?![a-zA-Z])|…/;
  let result = "", done = 0;
  for (const found of text.matchAll(/\\d?frac\s*(?=\{)/g)) {
    if (found.index! < done) continue;
    const top = braced(text, found.index! + found[0].length), gap = top ? text.slice(top.end).search(/\S/) : -1;
    const bottom = top && gap >= 0 ? braced(text, top.end + gap) : undefined;
    const brace = !top || !bottom ? undefined
      : count.test(top.body) && dots.test(bottom.body) ? `\\overbrace{${bottom.body.trim()}}^{${top.body.trim()}}`
      : count.test(bottom.body) && dots.test(top.body) ? `\\underbrace{${top.body.trim()}}_{${bottom.body.trim()}}` : undefined;
    if (!brace) continue;
    result += text.slice(done, found.index) + brace;
    done = bottom!.end;
  }
  return result + text.slice(done);
}

/** A formula written over several lines is one formula: what follows works line by line and would take it apart. */
const formulasOnOneLine = (text: string) => (text.match(/(?<!\\)\$/g)?.length ?? 0) % 2 ? text : text.replace(/\$\$([\s\S]*?)\$\$|(?<!\\)\$((?:\\\$|[^$])*)\$/g, (whole, display: string | undefined, inline: string | undefined) =>
  display !== undefined ? display.includes("\n") ? `$$${display.trim().replace(/\s*\n\s*/g, " ")}$$` : whole : !inline?.includes("\n") || /[㐀-鿿]/.test(inline) ? whole : `$${inline.trim().replace(/\s*\n\s*/g, " ")}$`);

/**
 * A line of answers read as rows set at their signs, "= 1193 && (6) (7443 + … = 4527 && 7. \\\\ 199 && 8.96": the numbers
 * stand after a space, as they do where the same line is read with "\\quad" before them.
 */
export const spaceBeforeNumbers = (text: string) => text.replace(/&{2,}\s*(?=[（(]\s*\d{1,2}\s*[)）]|\d{1,2}\s*[.．])/g, "\\quad ");

/**
 * A cell set over several columns is only what is in it: no formula here can hold one. A row of dots between the lines
 * of a sum is read as one, sometimes without its columns: "\\multicolumn{}{\\text{……}}".
 */
export const plainWideCells = (text: string) =>
  text.replace(/\\multicolumn\s*\{[^{}]*\}\s*(?:\{[lcr|@\s]*\}\s*)?\{((?:[^{}]|\{[^{}]*\})*)\}/g, "$1");

export function ocrBlockText(type: string, raw: string): string {
  if (type === "table") return /<table/i.test(raw) ? markdownTable(raw) : raw.trim();
  let text = raw.replace(/<\/?center>/gi, "").trim();
  if (type === "doc_title" || type === "paragraph_title") text = text.replace(/^#{1,6}\s+/, "");
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, body: string) => `$$${body.trim()}$$`).replace(/\\\(([\s\S]*?)\\\)/g, (_, body: string) => `$${body.trim()}$`);
  // Two display formulas are two lines: a line that opens and closes with "$$" is taken for one.
  text = formulasOnOneLine(text).replace(/(\$\$[^$]+\$\$)[^\S\n]+(?=\$\$[^$]+\$\$)/g, "$1\n");
  // "图$23 - 1$" is a figure's number, and no subtraction.
  text = text.replace(/图\s*\$\s*(\d+)\s*[-–]\s*(\d+)\s*\$/g, "图$1-$2");
  return endedAtBlanks(blanksOutsideMath(bracesForCounts(spaceBeforeNumbers(plainWideCells(text)))));
}

/**
 * Boxes are whole-page `[[x1, y1, x2, y2], …]` in 0..1000; a block may list several. A picture without a width or a
 * height is none, and says nothing against the rest of the page: what is printed and in no block is looked for later.
 */
function boxes(value: string, picture = false): OcrBox[] {
  const numbers = value.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (!numbers.length || numbers.length % 4) throw new OcrError("OCR 区域坐标无效。");
  const result: OcrBox[] = [];
  for (let index = 0; index < numbers.length; index += 4) {
    const [a, b, c, d] = numbers.slice(index, index + 4).map(n => Math.min(1000, Math.max(0, n)));
    // Corners given in the other order ("[96,219,249,213]") still bound the block; its page is not read again for that.
    const [x1, y1, x2, y2] = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
    if (!(x2 > x1 && y2 > y1)) {
      if (picture) continue;
      throw new OcrError("OCR 区域坐标无效。");
    }
    result.push([x1, y1, x2 - x1, y2 - y1]);
  }
  return result;
}
const union = (items: OcrBox[]): OcrBox => {
  const left = Math.min(...items.map(box => box[0])), top = Math.min(...items.map(box => box[1]));
  return [left, top, Math.max(...items.map(box => box[0] + box[2])) - left, Math.max(...items.map(box => box[1] + box[3])) - top];
};

/**
 * Option figures sometimes come back inside the box of their letter (“A.” spanning the
 * figure) instead of as images. Split such a box after the letter so the figure is kept;
 * the figure checks that follow still correct the crop against the page.
 */
function splitOptionFigures(layouts: OcrLayout[], page: { width: number; height: number }): OcrLayout[] {
  const heights = layouts.filter(layout => layout.type === "text" && layout.text && !OPTION_LABEL.test(layout.text) && layout.text.length <= 30 && !TALL_FORMULA.test(layout.text))
    .map(layout => layout.box[3] * page.height / 1000).sort((a, b) => a - b);
  if (!heights.length) return layouts;
  const label = heights[Math.floor(heights.length / 2)] * 1.3 / page.width * 1000;
  return layouts.flatMap(layout => {
    if (layout.type !== "text" || !OPTION_LABEL.test(layout.text ?? "") || layout.box[2] < label * 2.5) return [layout];
    const [x, y, width, height] = layout.box;
    return [{ ...layout, box: [x, y, label, height] }, { id: `${layout.id}_figure`, type: "image", box: [x + label, y, width - label, height] }];
  });
}

/** Whether a block's box lies within another's, give or take a few thousandths of the page. */
class CutOffReading extends OcrError {
  constructor(readonly text: string) { super("DeepSeek OCR 的识别结果不完整。"); }
}
/**
 * What a reading had of the page before it went round in a loop until it was cut off, for the rest to be read apart: the
 * same page often loops each time. Undefined for a reading that failed in any other way.
 */
export function readBeforeLoop(error: unknown, page: { width: number; height: number }): OcrReference | undefined {
  if (!(error instanceof CutOffReading)) return undefined;
  const blocks = blocksOf(error.text);
  if (withoutLoops(blocks).length === blocks.length) return undefined;
  try { return normalizeDeepSeekOcr(error.text, page); } catch { return undefined; }
}

const holds = (outer: OcrBox, inner: OcrBox) => inner[0] >= outer[0] - 3 && inner[1] >= outer[1] - 3
  && inner[0] + inner[2] <= outer[0] + outer[2] + 3 && inner[1] + inner[3] <= outer[1] + outer[3] + 3;
/** Smaller than any character printed on a page's image, in pixels; type that small could not be read. */
const LEAST_AREA = 25;

const blocksOf = (text: string) => [...text.matchAll(BLOCK)].map((block, index, all) => ({ kind: block[1].trim(), place: block[2], raw: text.slice(block.index + block[0].length, all[index + 1]?.index ?? text.length) }));

/** The least times the same words are read at the same place for the reading to have been going round in a loop. */
const LEAST_LOOP = 3;
/**
 * A reading can stop getting on and write one block over and over, hundreds of times, until it is cut off. Those blocks say
 * nothing of the page, nor do the ones before them with the same words elsewhere; what was read before them does.
 */
function withoutLoops<T extends { kind: string; place: string; raw: string }>(blocks: readonly T[]): T[] {
  const key = (block: T) => JSON.stringify([block.kind, block.place, block.raw.trim()]), times = new Map<string, number>();
  for (const block of blocks) if (block.raw.trim()) times.set(key(block), (times.get(key(block)) ?? 0) + 1);
  const looped = blocks.map(block => (times.get(key(block)) ?? 0) >= LEAST_LOOP);
  // The last of them is cut off in the middle.
  for (let at = 1; at < blocks.length; at++) if (looped[at - 1] && blocks[at].place === blocks[at - 1].place) looped[at] = true;
  for (let at = blocks.length - 2; at >= 0; at--) if (looped[at + 1] && blocks[at].raw.trim() === blocks[at + 1].raw.trim()) looped[at] = true;
  return blocks.filter((_, index) => !looped[index]);
}

/** Turns the raw page text, with its `<｜ref｜>type<｜/ref｜><｜box｜>…<｜/box｜>` markers, into a page reference. */
export function normalizeDeepSeekOcr(text: string, page: { width: number; height: number }): OcrReference {
  const blocks = blocksOf(text);
  if (!blocks.length) throw new OcrError(text.trim() ? "OCR 没有返回内容位置。" : "OCR 没有识别出这一页的内容。");
  const read = withoutLoops(blocks).map(({ kind, place, raw }) => ({ kind, found: boxes(place, kind === "image" && !raw.trim()), raw })).filter(item => item.found.length);
  if (!read.length) throw new OcrError("OCR 没有识别出这一页的内容。");
  // A list is only the frame around its items, each of which comes as a block of its own: a question's options, or its
  // parts. Taken for something to look at, the items were cut out once more as a picture beside their own words.
  const frame = (item: typeof read[number]) => item.kind === "list" && !item.raw.trim()
    && read.some(other => other !== item && other.raw.trim() && other.found.some(box => item.found.some(outer => holds(outer, box))));
  const layouts: OcrLayout[] = read.flatMap((item, index) => {
    const { raw, kind, found } = item;
    if (frame(item)) return [];
    // What is of a kind that is not known and has no words is something to look at.
    const type = TYPES[kind] ?? (kind !== "text" && !raw.trim() ? "image" : /^\s*(?:\$\$|\\\[)/.test(raw) ? "display_formula" : "text");
    if (type === "image") return found.map((box, part) => ({ id: `block_${index + 1}${found.length > 1 ? `_${part + 1}` : ""}`, type, box }));
    const content = ocrBlockText(type, raw), place = union(found);
    // A reader can write out its own instructions, two thousand characters of them, as a small block's words.
    if (content.length >= 400 && place[2] * page.width * place[3] * page.height / 1e6 < content.length * LEAST_AREA) return [];
    return content ? [{ id: `block_${index + 1}`, type, box: place, text: content }] : [];
  });
  const split = splitOptionFigures(layouts, page);
  return {
    unitId: "page_1", provider: "deepseek-ocr", status: "unverified-reference",
    coordinateSystem: "whole-page-0..1000-[x,y,width,height]", sourcePageSize: page, layouts: split, tables: [],
    imageCandidates: split.filter(layout => layout.type === "image").map(layout => ({ id: layout.id, type: "image", sourceImageId: "page_1", box: layout.box }))
  };
}

function serviceError(status: number, message: unknown): OcrError {
  const detail = typeof message === "string" && message ? `：${message.slice(0, 200)}` : "";
  if (status === 401) return new OcrError("DeepSeek API Key 无效，请检查后重新填写。", true);
  if (status === 402) return new OcrError("DeepSeek 账户余额不足，请充值后重试。", true);
  if (status === 403) return new OcrError(`DeepSeek 拒绝了识别请求${detail || "。"}`, true);
  if (status === 429) return new OcrError("DeepSeek OCR 请求过于频繁，请稍后再试。");
  return new OcrError(`DeepSeek OCR 识别未完成${status === 200 ? "" : `（HTTP ${status}）`}${detail || "。"}`);
}

function multipart(parts: { name: string; value: Buffer | string; fileName?: string }[]) {
  const boundary = `chalklee-${randomUUID()}`;
  // Built by hand: a proxied Chromium session does not take FormData bodies.
  const body = new Uint8Array(Buffer.concat([...parts.flatMap(part => [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"${part.fileName ? `; filename="${part.fileName.replace(/["\r\n]/g, "_")}"\r\nContent-Type: ${/\.pdf$/i.test(part.fileName) ? "application/pdf" : "image/png"}` : ""}\r\n\r\n`),
    Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value), Buffer.from("\r\n")
  ]), Buffer.from(`--${boundary}--\r\n`)]));
  return { body, type: `multipart/form-data; boundary=${boundary}` };
}

/** A connection that drops is there again a moment later; the page would otherwise go to the model, which takes far longer. */
const CONNECTION_WAITS_MS = [1000, 2000];

async function send(connection: DeepSeekOcrConnection, form: ReturnType<typeof multipart>, signal: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  for (let tries = 0; ; tries++) {
    try {
      return await (connection.fetch ?? fetch)(OCR_URL, {
        method: "POST", body: form.body, redirect: "error", signal: AbortSignal.any([signal, timeout]),
        headers: { Authorization: `Bearer ${connection.apiKey}`, "Content-Type": form.type }
      });
    } catch {
      signal.throwIfAborted();
      if (timeout.aborted) throw new OcrError("DeepSeek OCR 识别超时。");
      if (tries >= CONNECTION_WAITS_MS.length) throw new OcrError("无法连接 DeepSeek，请检查网络后重试。");
      await delay(CONNECTION_WAITS_MS[tries], undefined, { signal });
    }
  }
}

/** Checks the key with DeepSeek's model list, which recognizes nothing and costs nothing. */
export async function checkDeepSeekKey(connection: DeepSeekOcrConnection, signal: AbortSignal): Promise<void> {
  let response: Response;
  try {
    response = await (connection.fetch ?? fetch)("https://api.deepseek.com/models", {
      redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]), headers: { Authorization: `Bearer ${connection.apiKey}` }
    });
  } catch {
    signal.throwIfAborted();
    throw new OcrError("无法连接 DeepSeek，请检查网络后重试。");
  }
  await response.body?.cancel();
  if (response.ok) return;
  if (response.status === 401 || response.status === 402) throw serviceError(response.status, undefined);
  throw new OcrError(`DeepSeek 暂时无法连接（HTTP ${response.status}），请稍后再试。`);
}

/** Uploads one page image at a time, or several pages as one PDF; recognition runs while the request stays open. */
export class DeepSeekPageRecognizer implements PageRecognizer {
  constructor(private readonly connection: DeepSeekOcrConnection) {}

  /**
   * Reads the pages of one PDF, given the size of each page's image. A page the service cuts off, leaves empty or does
   * not place is left out of the result; the other pages are not read again for it.
   */
  async recognizePages(pdf: Buffer, sizes: readonly { width: number; height: number }[], fileName: string, signal: AbortSignal): Promise<(OcrReference | undefined)[]> {
    const form = multipart([{ name: "purpose", value: "rich_layout_recognition" }, { name: "file", value: pdf, fileName }]);
    for (let waits = 0; ;) {
      const response = await send(this.connection, form, signal);
      if (response.status === 429 && waits < 5) {
        await response.body?.cancel();
        await delay(1000 * 2 ** waits++, undefined, { signal });
        continue;
      }
      const value = await response.json().catch(() => undefined);
      if (!response.ok || value?.error) throw serviceError(response.status, value?.error?.message);
      if (!Array.isArray(value?.pages) || value.pages.length !== sizes.length) throw new OcrError("DeepSeek OCR 返回的页数与原稿不一致。");
      const inOrder = value.pages.every((page: any) => Number.isInteger(page?.index)) ? [...value.pages].sort((a: any, b: any) => a.index - b.index) : value.pages;
      return sizes.map(({ width, height }, at) => {
        const page = inOrder[at];
        if (typeof page?.text !== "string" || page.finish_reason === "length") return undefined;
        try { return normalizeDeepSeekOcr(page.text, { width, height }); } catch { return undefined; }
      });
    }
  }

  async recognize(png: string, fileName: string, signal: AbortSignal): Promise<OcrReference> {
    const image = Buffer.from(png, "base64");
    const size = pngSize(image);
    return normalizeDeepSeekOcr(await this.read(image, fileName, signal), size);
  }

  /** The words of a small picture without their places, which the service leaves out where there are only a few. */
  async readWords(png: Buffer, fileName: string, signal: AbortSignal): Promise<string> {
    return (await this.read(png, fileName, signal)).replace(/<｜(?:ref|box)｜>(?:[^<]*<｜\/(?:ref|box)｜>)?/g, "").replace(/<｜[^｜]*｜>/g, "").trim();
  }

  private async read(image: Buffer, fileName: string, signal: AbortSignal): Promise<string> {
    const form = multipart([{ name: "purpose", value: "rich_layout_recognition" }, { name: "file", value: image, fileName }]);
    for (let waits = 0, emptyRetried = false; ;) {
      const response = await send(this.connection, form, signal);
      // A rate limit turns the upload away before recognition starts, so it is not billed twice.
      if (response.status === 429 && waits < 5) {
        await response.body?.cancel();
        await delay(1000 * 2 ** waits++, undefined, { signal });
        continue;
      }
      // While recognizing, the service may send newlines first; the whole body is still one JSON object.
      const value = await response.json().catch(() => undefined);
      if (!response.ok || value?.error) throw serviceError(response.status, value?.error?.message);
      const result = Array.isArray(value?.pages) && value.pages.length === 1 ? value.pages[0] : undefined;
      if (typeof result?.text !== "string") throw new OcrError("DeepSeek OCR 返回的页数与原稿不一致。");
      if (result.finish_reason === "length") throw new CutOffReading(result.text);
      // Pages sometimes come back empty at random; asking again often reads them.
      if (!result.text.trim() && !emptyRetried) { emptyRetried = true; continue; }
      return result.text;
    }
  }
}
