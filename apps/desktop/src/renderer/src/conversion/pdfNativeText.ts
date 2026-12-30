import type { PDFPageProxy } from "pdfjs-dist";
import { loadPdfCore } from "../viewers/pdfLibrary";
import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import type { ChalkLeeBlockNode, ChalkLeeInlineNode, ChalkLeeMark } from "@chalklee/format";
import { pdfTextLayerThin } from "../../../shared/conversion/pdfPage";
import type { ImportImage, ImportUnit } from "../../../shared/conversion/types";
import { joinWrappedLines, mergeAdjacentBlanks, normalizeNumberedBlanks, paragraphEndsAt, splitWordSourceBlocks, tidyWordInlines, wordSourceText } from "../../../shared/conversion/wordSource";
import { baselineFractions, drawnRootBar, joinPdfEquations, rebuildPdfFormulas, runLatex, settleRaisedEquations, type PdfRun, type UprightTest } from "./pdfFormulaLayout";
import { pdfFigureAreas, pdfFrameAreas, pdfTableAreas, type PdfFigureArea } from "./pdfFigureAreas";

type Matrix = number[];
type Box = [number, number, number, number];
/** `rules`: the page's printed horizontal rules, where forms drawn on the page put them too; `formulaRules`: those and
 * the shorter bars of fractions and roots; `paths`: everything it draws that shows, where figures are looked for. */
export interface PdfNativeGeometry { transform: Matrix; width: number; height: number; rules: Box[]; formulaRules?: Box[]; paths?: Box[];
  /** The corners of each of `paths` drawn with straight lines only, where its labels are set; none for a curve. */
  corners?: Map<Box, [number, number][]>;
  /** The colour each of `paths` is filled with; none for one only stroked. */
  paints?: Map<Box, string>;
  /** Those of `paths` drawn as a box: straight along most of each side, its corners square or rounded. */
  boxes?: Set<Box>;
  /** Those of `paths` drawn as a whole root sign, its bar with it in one stroke. */
  signs?: Set<Box>; invisibleText: boolean; fullPageImage: boolean;
  /** Where runs of words set in white or drawn invisibly begin, in the page's own space as its text items are placed. */
  hiddenText?: [number, number][];
  fonts?: Record<string, { bold: boolean; italic: boolean; name?: string; measure: (text: string, size: number) => number }> }
const multiply = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const bounds = (m: Matrix, x: number, y: number, width: number, height: number): Box => {
  const p = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([a, b]) => [m[0] * a + m[2] * b + m[4], m[1] * a + m[3] * b + m[5]]);
  const left = Math.min(...p.map(v => v[0])), top = Math.min(...p.map(v => v[1]));
  return [left, top, Math.max(...p.map(v => v[0])) - left, Math.max(...p.map(v => v[1])) - top];
};

const { OPS } = await loadPdfCore();
const PAINTED = new Set<number>([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
const STROKED = new Set<number>([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);

/** Keep real horizontal rules (including numbered fill-in lines), not just the
 * PDF text stream: dropping an underline can change the meaning of a question. */
export async function pdfNativeGeometry(page: PDFPageProxy): Promise<PdfNativeGeometry> {
  const viewport = page.getViewport({ scale: 1 }), ops = await page.getOperatorList();
  let matrix: Matrix = [1, 0, 0, 1, 0, 0], invisibleText = false, fullPageImage = false;
  const stack: Matrix[] = [], rules: Box[] = [], formulaRules: Box[] = [], paths: Box[] = [], corners = new Map<Box, [number, number][]>(), paints = new Map<Box, string>(), boxes = new Set<Box>(), signs = new Set<Box>();
  // Where forms are drawn (an equation editor's equations often are), and in what colours, for the shapes that show.
  let placed: Matrix = [1, 0, 0, 1, 0, 0], fill = "#000000", stroke = "#000000", fillAlpha = 1, strokeAlpha = 1;
  // Where the next words start, while it is known: after words are shown it has moved on by their width.
  let textMatrix: Matrix | undefined, lineMatrix: Matrix = [1, 0, 0, 1, 0, 0], leading = 0, rise = 0, renderMode = 0;
  const placedStack: { placed: Matrix; fill: string; stroke: string; fillAlpha: number; strokeAlpha: number; leading: number; rise: number; renderMode: number }[] = [], forms: Matrix[] = [];
  const hiddenText: [number, number][] = [];
  const line = (matrix: Matrix) => { lineMatrix = matrix; textMatrix = matrix; };
  const fonts: NonNullable<PdfNativeGeometry["fonts"]> = {};
  const context = document.createElement("canvas").getContext("2d");
  ops.fnArray.forEach((op, i) => {
    const args = ops.argsArray[i];
    if (op === OPS.setFont && !fonts[args[0]]) {
      try {
        const font = page.commonObjs.get(args[0]);
        if (context && font?.loadedName) fonts[args[0]] = { bold: !!(font.bold || font.black || /bold|black|demi/i.test(font.name ?? "")), italic: !!(font.italic || /italic|oblique/i.test(font.name ?? "")), name: font.name ?? "",
          measure: (text, size) => { context.font = `${size}px "${font.loadedName}"`; return context.measureText(text).width; } };
      } catch { /* Unavailable font metrics keep partial underlines on the visual path. */ }
    }
    if (op === OPS.save) { stack.push([...matrix]); placedStack.push({ placed: [...placed], fill, stroke, fillAlpha, strokeAlpha, leading, rise, renderMode }); }
    else if (op === OPS.restore) {
      matrix = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      ({ placed, fill, stroke, fillAlpha, strokeAlpha, leading, rise, renderMode } = placedStack.pop() ?? { placed: [1, 0, 0, 1, 0, 0], fill: "#000000", stroke: "#000000", fillAlpha: 1, strokeAlpha: 1, leading: 0, rise: 0, renderMode: 0 });
    }
    else if (op === OPS.transform) { matrix = multiply(matrix, args); placed = multiply(placed, args); }
    else if (op === OPS.paintFormXObjectBegin) { forms.push([...placed]); if (args?.[0]?.length === 6) placed = multiply(placed, Array.from(args[0] as ArrayLike<number>)); }
    else if (op === OPS.paintFormXObjectEnd) placed = forms.pop() ?? placed;
    else if (op === OPS.setFillRGBColor && typeof args?.[0] === "string") fill = args[0].toLowerCase();
    else if (op === OPS.setStrokeRGBColor && typeof args?.[0] === "string") stroke = args[0].toLowerCase();
    else if (op === OPS.setGState && Array.isArray(args?.[0])) for (const [key, value] of args[0] as [string, unknown][]) {
      if (key === "ca" && typeof value === "number") fillAlpha = value;
      if (key === "CA" && typeof value === "number") strokeAlpha = value;
    }
    else if (op === OPS.setTextRenderingMode) { renderMode = args[0]; if ([3, 7].includes(renderMode)) invisibleText = true; }
    else if (op === OPS.beginText) line([1, 0, 0, 1, 0, 0]);
    else if (op === OPS.setTextMatrix) line(Array.from((args?.length === 6 ? args : args?.[0]) as ArrayLike<number>));
    else if (op === OPS.moveText || op === OPS.setLeadingMoveText) {
      if (op === OPS.setLeadingMoveText) leading = -args[1];
      line(multiply(lineMatrix, [1, 0, 0, 1, args[0], args[1]]));
    } else if (op === OPS.nextLine) line(multiply(lineMatrix, [1, 0, 0, 1, 0, -leading]));
    else if (op === OPS.setLeading) leading = args[0];
    else if (op === OPS.setTextRise) rise = args[0];
    else if (op === OPS.showText || op === OPS.showSpacedText) {
      if (textMatrix && ([3, 7].includes(renderMode) || /^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/.test(fill))) {
        const start = multiply(placed, multiply(textMatrix, [1, 0, 0, 1, 0, rise]));
        hiddenText.push([start[4], start[5]]);
      }
      textMatrix = undefined;
    }
    else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject].includes(op)) {
      const box = bounds(multiply(viewport.transform, matrix), 0, 0, 1, 1);
      if (box[2] * box[3] > viewport.width * viewport.height * .65) fullPageImage = true;
    } else if (op === OPS.constructPath && args?.[2]?.length === 4 && PAINTED.has(args[0])) {
      const [x, y, right, bottom] = args[2];
      // An invisible path is neither a figure nor a rule under the words.
      const strokes = STROKED.has(args[0]) && strokeAlpha > .02, fills = args[0] !== OPS.stroke && args[0] !== OPS.closeStroke && fillAlpha > .02;
      if (!strokes && !fills) return;
      const box = bounds(multiply(viewport.transform, placed), x, y, right - x, bottom - y);
      if ([OPS.stroke, OPS.fill, OPS.eoFill].includes(args[0]) && box[2] >= 8 && box[3] <= 1.5) rules.push(box);
      if (strokes && stroke !== "#ffffff" || fills && fill !== "#ffffff") {
        if (box[2] >= 2 && box[3] <= 1.5) formulaRules.push(box);
        paths.push(box);
        if (fills && fill !== "#ffffff") paints.set(box, fill);
        if (box[2] >= 8 && box[3] >= 3 && boxOutline(args[1]?.[0], multiply(viewport.transform, placed), box)) boxes.add(box);
        const points = straightCorners(args[1]?.[0], multiply(viewport.transform, placed));
        if (points) corners.set(box, points);
        const bar = points && drawnRootBar(points);
        if (bar) { formulaRules.push(bar); signs.add(box); }
      }
    }
  });
  return { transform: viewport.transform, width: viewport.width, height: viewport.height, rules, formulaRules, paths, corners, paints, boxes, signs, invisibleText, fullPageImage, fonts, hiddenText };
}

/** Whether a path, `box` on the page, is drawn as a box: straight lines along at least 60% of each of its sides. */
function boxOutline(path: unknown, matrix: Matrix, box: Box): boolean {
  if (!path || typeof path !== "object" || !("length" in path) || typeof (path as ArrayLike<unknown>)[0] !== "number") return false;
  const data = path as ArrayLike<number>, along = [0, 0, 0, 0];
  const place = (x: number, y: number): [number, number] => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
  const line = ([x1, y1]: [number, number], [x2, y2]: [number, number]) => {
    if (Math.abs(y1 - y2) < .5) along[Math.abs(y1 - box[1]) < 1.5 ? 0 : Math.abs(y1 - box[1] - box[3]) < 1.5 ? 1 : 4] += Math.abs(x2 - x1);
    if (Math.abs(x1 - x2) < .5) along[Math.abs(x1 - box[0]) < 1.5 ? 2 : Math.abs(x1 - box[0] - box[2]) < 1.5 ? 3 : 4] += Math.abs(y2 - y1);
  };
  let current: [number, number] | undefined, start: [number, number] | undefined;
  for (let at = 0; at < data.length;) {
    const op = data[at++];
    if (op === 0) current = start = place(data[at++], data[at++]);
    else if (op === 1) { const next = place(data[at++], data[at++]); if (current) line(current, next); current = next; }
    else if (op === 2) { current = place(data[at + 4], data[at + 5]); at += 6; }
    else if (op === 3) { if (current && start) line(current, start); current = start; }
    else return false;
  }
  return along[0] >= box[2] * .6 && along[1] >= box[2] * .6 && along[2] >= box[3] * .6 && along[3] >= box[3] * .6;
}

/** The points a path drawn with straight lines only joins, on the page; `undefined` for a curve, or a path already drawn. */
function straightCorners(path: unknown, matrix: Matrix): [number, number][] | undefined {
  if (!path || typeof path !== "object" || !("length" in path) || typeof (path as ArrayLike<unknown>)[0] !== "number") return undefined;
  const data = path as ArrayLike<number>, points: [number, number][] = [];
  for (let at = 0; at < data.length;) {
    const op = data[at++];
    if (op === 3) continue;
    if (op !== 0 && op !== 1) return undefined;
    const x = data[at++], y = data[at++];
    points.push([matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]]);
  }
  return points.length ? points : undefined;
}

const printedParts = (run: PdfRun) => run.parts ?? [run];
/** `labels`: the question number or option letter opening the strip's line, kept as text before it. `cut`: the type one was
 * printed in together with the words after it, and those words. */
type PdfFormulaBand = { top: number; bottom: number; runs: PdfRun[]; rules: Set<number>; labels?: PdfRun[]; cut?: Map<PdfRun, PdfRun> };
/** A question number, a numbered part or an option letter printed by itself. */
/** What a figure beside the lines it goes with stays before: a question, an option, a part, a section, a solution. */
const PART_START = /^\s*(?:\d{1,3}\s*[.．、](?!\d)|[（(]?[A-H][)）]?\s*[.．、]|[（(]\d{1,2}[)）]|[一二三四五六七八九十]+\s*[、.．]|【|(?:答案|解析|解|证明)\s*[:：])/;
const LEADING_LABEL = /^\s*(?:\d{1,3}\s*[.．、]|[（(]\d{1,2}[)）]|[A-H]\s*[.．、]|【(?:答案|解析|详解|分析|解答|解|证明|点睛|点评)】)\s*$/;
/** The same, or the mark of an answer or a solution, printed in one piece with the words after it: "3．已知直线", "【解析】过点". */
const OPENING_LABEL = /^(\s*(?:\d{1,3}\s*[.．、](?!\d)|[（(]\d{1,2}[)）]|[A-H]\s*[.．、]|【(?:答案|解析|详解|分析|解答|解|证明|点睛|点评)】)\s*)\S/;
/** A line's type cut in two after its label. One piece holding both is cut by how wide its characters are, a Chinese one as
 * wide as the type is high and the others sharing what is left; `swap` is that piece and what is left of it. */
function cutLabel(run: PdfRun): { from: PdfRun; label: PdfRun; rest: PdfRun; swap?: [PdfRun, PdfRun] } | undefined {
  const opening = OPENING_LABEL.exec(run.item.str)?.[1];
  // The words before a formula's own letters ("1．已知集合A={x|x" with its raised 3) are cut as others are.
  if (!opening || run.math && !(run.math.prefix.length > opening.length && run.item.str.startsWith(run.math.prefix))) return undefined;
  const math = run.math && { ...run.math, prefix: run.math.prefix.slice(opening.length) };
  const parts = printedParts(run), first = parts[0], str = run.item.str.slice(opening.length), bare = (text: string) => text.replace(/\s+/g, "");
  for (let end = 1; end < parts.length; end++) {
    const printed = bare(parts.slice(0, end).map(part => part.item.str).join(""));
    if (printed.length < bare(opening).length) continue;
    if (printed !== bare(opening)) break;
    const last = parts[end - 1], next = parts[end];
    return { from: run, label: { ...first, item: { ...first.item, str: opening.trim() }, width: last.x + last.width - first.x, parts: parts.slice(0, end) },
      rest: { ...run, item: { ...run.item, str }, x: next.x, width: run.x + run.width - next.x, ...(math ? { math } : {}), parts: parts.slice(end) } };
  }
  if (!first.item.str.startsWith(opening) || first.item.str.length === opening.length) return undefined;
  const square = (text: string) => text.match(/[\u2E80-\uFFEF]/g)?.length ?? 0, narrow = (text: string) => [...text].length - square(text);
  const spare = (first.width - square(first.item.str) * first.height) / Math.max(1, narrow(first.item.str)) / first.height;
  // Type set wider or closer than that is shared out by halves.
  const half = !narrow(first.item.str) || spare < .15 || spare > .8 ? .5 : spare, wide = (text: string) => square(text) + narrow(text) * half;
  const share = (text: string) => first.width * wide(text) / wide(first.item.str), width = share(opening);
  const left: PdfRun = { ...first, item: { ...first.item, str: first.item.str.slice(opening.length) }, x: first.x + width, width: first.width - width };
  return { from: run, label: { ...first, item: { ...first.item, str: opening.trimEnd() }, width: share(opening.trimEnd()) }, swap: [first, left],
    rest: run.parts ? { ...run, item: { ...run.item, str }, x: left.x, width: run.x + run.width - left.x, ...(math ? { math } : {}), parts: [left, ...run.parts.slice(1)] } : left };
}
/** The answer to a question with options, all of its line. */
const ANSWER_KEY = /^\s*【\s*答\s*案\s*】\s*[A-H]{1,8}\s*$/;
const SCRIPT_TEXT = /^[A-Za-z0-9+\-−–()·.|′″△▱□⊙]{1,8}$/;
/** What a quantity is of, in words under its letter: S四边形ABCD, F浮. */
const SCRIPT_WORDS = /^\p{Script=Han}{1,5}$/u;
const FORMULA_TAIL = /[A-Za-z0-9.()[\]]+$/;
const FORMULA_HEAD = /^[A-Za-z0-9]+/;
// Math structure needs its pixels where positions did not settle it: a root whose bar was not found, a sum or an integral
// with its limits, letters of an equation not rebuilt (U+1D400–1D7FF) and unmapped glyphs (�). Signs printed in a line
// (∠, ⊥, ≤, ∈, ⇒ and the like) are ordinary text.
const FORMULA_SYMBOL = /[√∛∜∑∏∫∬∭∮\p{Co}\uFFFD\u0000-\u0008]|[\u{1D400}-\u{1D7FF}]/u;

/** The formula a script belongs to: no printed (2) subquestion number, and no bracket opened
 * outside it, so c(H⁺) keeps "c(" as text. */
function formulaToken(text: string): string {
  let token = text.match(FORMULA_TAIL)?.[0] ?? "";
  token = token.replace(/^\(\d{1,2}\)/, "");
  // The leaders of a contents page are no formula, though its page number is set smaller.
  if (/^\.*$/.test(token)) return "";
  const open: number[] = [];
  [...token].forEach((character, index) => {
    if ("([".includes(character)) open.push(index);
    else if (")]".includes(character)) open.pop();
  });
  // A closing bracket may carry the script itself: [Cu(NH₃)₄]²⁺.
  return open.length ? token.slice(open.at(-1)! + 1) : token;
}

function formulaText(text: string, upright: boolean): string {
  if (SCRIPT_WORDS.test(text)) return `\\text{${text}}`;
  const value = text.replace(/[−–]/g, "-").replace(/·/g, "\\cdot ").replace(/△/g, "\\triangle ").replace(/□/g, "\\square ").replace(/⊙/g, "\\odot ");
  return upright && /[A-Za-z]/.test(text) ? `\\mathrm{${value}}` : value;
}

/** A printed sub- or superscript right after a formula run (NaNO₂, Na⁺, NO₂⁻, L⁻¹, N_A) is
 * already exact: rebuild it from glyph positions instead of recognizing the page again. */
function attachPdfScripts(runs: PdfRun[], geometry: PdfNativeGeometry): PdfRun[] {
  const upright = (run: PdfRun) => !(run.italic || geometry.fonts?.[run.item.fontName]?.italic || Math.abs(run.item.transform[2]) > .01);
  const owners = new Map<PdfRun, { base: PdfRun; kind: "sub" | "sup" }>();
  const maxGap = runs.reduce((largest, run) => Math.max(largest, run.height / 2), 0);
  // A full stop, comma or bracket by itself is no script, though set after a larger bracket: (4,0).
  for (const script of runs.filter(run => (SCRIPT_TEXT.test(run.item.str.trim()) || SCRIPT_WORDS.test(run.item.str.trim())) && !/^[.,()|]+$/.test(run.item.str.trim())).sort((a, b) => a.x - b.x)) {
    const words = SCRIPT_WORDS.test(script.item.str.trim());
    let best: { base: PdfRun; kind: "sub" | "sup"; gap: number } | undefined;
    for (const anchor of runs) {
      const gap = Math.abs(script.x - anchor.x - anchor.width);
      if (gap >= maxGap || (best && gap >= best.gap)) continue;
      // Follows a formula run, or a script already attached to one (SO₄²⁻).
      const base = owners.get(anchor)?.base ?? anchor;
      if (anchor === script || base === script || owners.has(base) || !(script.height < base.height * .82 && gap < base.height * .5)) continue;
      const dy = script.y - base.y;
      // Smaller type set right against it on its line, or just under, is a subscript however little it drops (T₂).
      const kind = dy > base.height * .08 && dy < base.height * .6 || dy >= -base.height * .03 && dy <= base.height * .08 && gap < base.height * .25 ? "sub"
        // After a bracket stretched round a fraction it stands at the bracket's top.
        : dy < -base.height * .15 && dy > -Math.max(base.height * .75, base.math || !base.box ? 0 : base.y - base.box.top) ? "sup" : undefined;
      // Set right against it and below its line: the words of the line after a small letter are none.
      if (!kind || (words && (kind !== "sub" || dy <= base.height * .08 || gap >= base.height * .25))) continue;
      if (words && (anchor !== base || !/(?:^|[^A-Za-z])[A-Zρηva]$/.test(base.item.str.trimEnd()))) continue;
      if (anchor !== base || formulaToken(base.item.str)) best = { base, kind, gap };
    }
    if (best) owners.set(script, best);
  }
  const scripts = new Map<PdfRun, Record<"sub" | "sup", PdfRun[]>>();
  for (const [script, { base, kind }] of owners) {
    const entry = scripts.get(base) ?? { sub: [], sup: [] };
    entry[kind].push(script); scripts.set(base, entry);
  }
  return runs.filter(run => !owners.has(run)).map(run => {
    const entry = scripts.get(run);
    if (!entry) return run;
    const token = formulaToken(run.item.str);
    const part = (list: PdfRun[]) => list.sort((a, b) => a.x - b.x).map(script => formulaText(script.item.str.trim(), upright(script))).join("");
    // A prime is printed raised but written after its letter: A′ is A'.
    const sup = part(entry.sup), primes = /^[′″]+$/.test(sup) ? sup.replace(/″/g, "''").replace(/′/g, "'") : undefined;
    const latex = (run.math ? run.math.latex : formulaText(token, upright(run))) + (entry.sub.length ? `_{${part(entry.sub)}}` : "") + (primes ?? (entry.sup.length ? `^{${sup}}` : ""));
    const right = Math.max(run.x + run.width, ...[...entry.sub, ...entry.sup].map(script => script.x + script.width));
    return { ...run, width: right - run.x, math: { prefix: run.math ? run.math.prefix : run.item.str.slice(0, -token.length), latex }, parts: [...printedParts(run), ...entry.sub, ...entry.sup] };
  });
}

const ARROWS: Record<string, string> = { "→": "xrightarrow", "⟶": "xrightarrow", "←": "xleftarrow", "⇌": "xrightleftharpoons", "⇋": "xrightleftharpoons", "⇄": "xrightleftharpoons", "=": "xlongequal", "═": "xlongequal" };

/** Reaction conditions printed small and centred over or under an arrow (干馏 over →,
 * 放电 and 充电 around ⇌) belong to that arrow; positions settle them exactly. */
function attachPdfArrowConditions(runs: PdfRun[], geometry: PdfNativeGeometry, body: number): PdfRun[] {
  const upright = (run: PdfRun) => !(run.italic || geometry.fonts?.[run.item.fontName]?.italic || Math.abs(run.item.transform[2]) > .01);
  const taken = new Set<PdfRun>(), rebuilt = new Map<PdfRun, PdfRun>();
  const condition = (list: PdfRun[]) => list.sort((a, b) => a.x - b.x).map(run => run.math
    ? (run.math.prefix ? `\\text{${run.math.prefix.trim()}}` : "") + run.math.latex
    : /^[A-Za-z0-9.()+\-]+$/.test(run.item.str.trim()) ? formulaText(run.item.str.trim(), upright(run)) : `\\text{${run.item.str.trim()}}`).join("");
  for (const arrow of runs) {
    const command = ARROWS[arrow.item.str.trim()];
    if (!command || arrow.math || arrow.height < body * .9) continue;
    const middle = arrow.y - arrow.height / 2;
    // A glyph the text layer cannot name is no condition: some equation fonts set an empty one over every long "=".
    // Its line is read from the page's picture, as any other line with such a glyph is.
    const near = runs.filter(run => run !== arrow && !taken.has(run) && run.height < arrow.height * .82 && !/[\\{}$^~\p{Co}\uFFFD]/u.test(run.item.str)
      && run.x + run.width / 2 > arrow.x - arrow.width * .5 && run.x + run.width / 2 < arrow.x + arrow.width * 1.5);
    const offset = (run: PdfRun) => (run.y - run.height / 2) - middle;
    const above = near.filter(run => -offset(run) > arrow.height * .4 && -offset(run) < arrow.height * 1.4);
    const below = near.filter(run => offset(run) > arrow.height * .4 && offset(run) < arrow.height * 1.4);
    if (!above.length && !below.length) continue;
    for (const run of [...above, ...below]) taken.add(run);
    // The arrow keeps its own position: spacing and overprint checks concern the printed line, not the conditions above it.
    rebuilt.set(arrow, { ...arrow, math: { prefix: "", latex: `\\${command}${below.length ? `[${condition(below)}]` : ""}{${condition(above)}}` },
      parts: [...printedParts(arrow), ...[...above, ...below].flatMap(printedParts)] });
  }
  return runs.filter(run => !taken.has(run)).map(run => rebuilt.get(run) ?? run);
}

/** Formulas that glyph positions cannot settle (conditions over an arrow, fractions, left
 * scripts, math symbols) become strips recognized from their pixels, with the rows in `more`;
 * the rest of the page keeps its exact native text. Too many strips leave the whole page to
 * visual recognition. */
function pdfFormulaBands(runs: PdfRun[], geometry: PdfNativeGeometry, body: number, settled: ReadonlySet<number>, local?: { spans: readonly [number, number][] }, more: readonly [number, number][] = []): PdfFormulaBand[] | undefined {
  const top = (run: PdfRun) => run.box?.top ?? run.y - run.height;
  const spans: [number, number][] = [...local?.spans ?? [], ...more];
  // Test only the runs whose centres can reach a line. Keep the original
  // order for forming the strips, since a printed label may consist of pieces.
  const centres = runs.map(run => ({ run, y: run.y - run.height / 2 })).sort((a, b) => a.y - b.y);
  const stacked = new Set<PdfRun>();
  for (const line of runs) {
    if (line.height < body * .9) continue;
    const start = top(line) - line.height * .75, end = line.y + line.height * .75;
    let lo = 0, hi = centres.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (centres[mid].y <= start) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < centres.length && centres[i].y < end; i++) {
      const { run, y } = centres[i];
      if (run === line || run.x >= line.x + line.width + line.height * .5 || run.x + run.width <= line.x - line.height * .5) continue;
      const scaled = run.height < body * .82;
      if (!scaled && (y <= top(line) - line.height * .5 || y >= line.y + line.height * .5)) continue;
      // Smaller type on the line's own baseline is ordinary text in the same row.
      if (Math.abs(run.y - line.y) > (scaled ? Math.min(run.height, line.height) * .2 : line.height * .3)) stacked.add(run);
    }
  }
  for (const run of runs) {
    // Small type over, under or beside a line, or full-size type stacked against it (a fraction whose bar is
    // drawn as a path): normal line spacing keeps the next line's centre well outside these windows.
    const small = stacked.has(run) && !/^[.,;:!?，。；：！？\s]+$/.test(run.item.str);
    // Stacked parts often sit in the gap between lines without touching either line's box.
    if (small) spans.push([top(run) - body * .35, run.y + body * .35]);
    else if (!run.math && FORMULA_SYMBOL.test(run.item.str)) spans.push([top(run), run.y]);
    // A character no one can name, taken into a formula, would be lost in it.
    else if (run.math && printedParts(run).some(part => /[\p{Co}\uFFFD]/u.test(part.item.str))) spans.push([top(run), run.box?.bottom ?? run.y]);
  }
  geometry.rules.forEach((rule, index) => {
    if (rule[2] > geometry.width * .4 || settled.has(index)) return;
    const inside = (run: PdfRun) => run.x >= rule[0] - 2 && run.x + run.width <= rule[0] + rule[2] + 2;
    if (runs.some(run => inside(run) && run.y <= rule[1] + .5 && run.y >= rule[1] - body * .7)
      && runs.some(run => inside(run) && top(run) >= rule[1] - .5 && top(run) <= rule[1] + body * .7)) spans.push([rule[1] - body * .7, rule[1] + body * .7]);
  });
  const bands: PdfFormulaBand[] = [];
  let coveredTo = -Infinity;
  for (const span of spans.sort((a, b) => a[0] - b[0])) {
    let [from, to] = span;
    // A previous strip was already expanded to include every overlapping
    // line. A seed wholly within that strip cannot grow beyond it.
    if (from < coveredTo && to <= coveredTo) continue;
    // A strip holds whole lines: a formula's own line and its stacked parts stay together.
    for (let changed = true; changed;) {
      changed = false;
      for (const run of runs) {
        if (Math.min(to, run.y) - Math.max(from, top(run)) > Math.min(1, run.height * .15) && (top(run) < from || run.y > to)) {
          from = Math.min(from, top(run)); to = Math.max(to, run.y); changed = true;
        }
      }
    }
    coveredTo = to;
    const last = bands.at(-1);
    if (last && from < last.bottom) { last.top = Math.min(last.top, from); last.bottom = Math.max(last.bottom, to); }
    else bands.push({ top: from, bottom: to, runs: [], rules: new Set() });
  }
  // Growing to whole lines can reach past more than the band before: overlapping strips would print the same lines twice.
  bands.sort((a, b) => a.top - b.top);
  for (let index = 1; index < bands.length;) {
    const before = bands[index - 1], band = bands[index];
    if (band.top < before.bottom) { before.bottom = Math.max(before.bottom, band.bottom); bands.splice(index, 1); }
    else index++;
  }
  for (const band of bands) {
    band.runs = runs.filter(run => Math.min(band.bottom, run.y) - Math.max(band.top, top(run)) > Math.min(1, run.height * .15));
    geometry.rules.forEach((rule, index) => { if (!settled.has(index) && rule[1] >= band.top - .5 && rule[1] <= band.bottom + .5) band.rules.add(index); });
  }
  if (!local && (bands.length > 12 || bands.reduce((count, band) => count + band.runs.length, 0) > runs.length * .6)) return undefined;
  // Converting by rules keeps a question number or option letter that opens a strip's line as text, so the question is
  // still found; the strip is cut after it.
  if (local) for (const band of bands) {
    // A label may be printed in pieces ("1" then "4."): the runs opening a line that together read as one.
    let found: PdfRun[][] = [];
    const cuts = new Map<PdfRun, NonNullable<ReturnType<typeof cutLabel>>>();
    for (const first of band.runs) {
      const line = band.runs.filter(run => Math.abs(run.y - first.y) < first.height * .3).sort((a, b) => a.x - b.x);
      if (line[0] !== first) continue;
      // "【答案】D" over a line with a tall formula is in the strip for its height alone.
      if (!line.some(run => run.math) && ANSWER_KEY.test(line.map(run => run.item.str).join(""))) { found.push(line); continue; }
      for (let end = 1; end <= Math.min(3, line.length); end++) {
        const pieces = line.slice(0, end), last = pieces[end - 1];
        if (last.math || end > 1 && last.x - (pieces[end - 2].x + pieces[end - 2].width) > first.height * .3) break;
        if (LEADING_LABEL.test(pieces.map(run => run.item.str).join(""))) { found.push(pieces); break; }
      }
      const cut = found.some(pieces => pieces.includes(first)) ? undefined : cutLabel(first);
      if (cut) { found.push([cut.label]); cuts.set(cut.label, cut); }
    }
    // Options side by side in the strip stay in it together, the first letter too: kept out, it would stand alone as
    // the only option. The question's number still opens the question.
    const letter = (pieces: PdfRun[]) => /^\s*[A-H]/.test(pieces.map(run => run.item.str).join(""));
    if (band.runs.some(run => !found.some(pieces => pieces.includes(run) || cuts.get(pieces[0])?.from === run) && /^\s*[A-H]\s*[.．、]/.test(run.item.str))) found = found.filter(pieces => !letter(pieces));
    const leading = found.flat();
    if (!leading.length || leading.length === band.runs.length) continue;
    for (const label of leading) {
      const cut = cuts.get(label);
      if (!cut) continue;
      runs.splice(runs.indexOf(cut.from), 1, label, cut.rest);
      band.runs = band.runs.map(run => run === cut.from ? cut.rest : run);
      if (cut.swap) (band.cut ??= new Map()).set(...cut.swap);
    }
    band.runs = band.runs.filter(run => !leading.includes(run));
    band.labels = leading;
  }
  return bands.filter(band => band.runs.length);
}

/** The page's type in runs, cut where there is a gap, with the Chinese ones kept: "细" and "菌" over an equals sign are one. */
function printedWords(parts: readonly { item: TextItem; x: number; y: number; width: number; height: number }[], geometry: PdfNativeGeometry): NonNullable<NonNullable<ImportUnit["pdfText"]>["words"]> {
  const rows: (typeof parts[number])[][] = [];
  for (const part of [...parts].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && part.y - row[0].y <= Math.min(row[0].height, part.height) * .2) row.push(part);
    else rows.push([part]);
  }
  const words: { text: string; x: number; y: number; right: number; height: number }[] = [];
  for (const row of rows) {
    let last: typeof words[number] | undefined;
    for (const part of row.sort((a, b) => a.x - b.x)) {
      if (last && part.x - last.right <= Math.min(last.height, part.height) * .6) {
        last.text += part.item.str;
        last.right = Math.max(last.right, part.x + part.width);
        last.height = Math.max(last.height, part.height);
      } else words.push(last = { text: part.item.str, x: part.x, y: part.y, right: part.x + part.width, height: part.height });
    }
  }
  return words.map(word => ({ ...word, text: word.text.replace(/\s+/g, "") })).filter(word => /\p{Script=Han}{2}/u.test(word.text)).map(({ text, x, y, right, height }) => ({ text,
    box: [x / geometry.width * 1000, (y - height) / geometry.height * 1000, (right - x) / geometry.width * 1000, height / geometry.height * 1000] }));
}

/**
 * Converting by rules (`local`): no model reads the page after it, so the page is read whatever it holds. Figures are
 * cut from it with their labels; formulas positions cannot settle, tables of words and lines the text cannot hold become
 * strips of the page in their place; the binding margin's turned words and a distributor's code in the margin are left
 * out. `spans`: rows found to need a strip by an earlier pass.
 */
const MATH_LETTER = /[\u{1D400}-\u{1D7FF}]/u;
/**
 * The Symbol font's own encoding, by code. The pieces it builds tall brackets, braces and integrals of, and the bar of a
 * root, are no characters: left out, they stay unread, and their rows are recognized from the page. Greek capitals that
 * look like Latin ones are written by their codes.
 */
const SYMBOL_ENCODING: ReadonlyMap<number, string> = new Map([
  ...[..." !∀#∃%&∋()∗+,−./0123456789:;<=>?≅\u0391\u0392\u03A7Δ\u0395ΦΓ\u0397\u0399ϑ\u039AΛ\u039C\u039D\u039FΠΘ\u03A1Σ\u03A4\u03A5ςΩΞΨ\u0396[∴]⊥_"].map((char, at) => [0x20 + at, char] as const),
  ...[..."αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼"].map((char, at) => [0x61 + at, char] as const),
  ...[..."ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑"].map((char, at) => [0xA1 + at, char] as const),
  [0xF1, "〉"], [0xF2, "∫"]
]);
/** A Symbol font's character as a text layer gives it: its code as Latin-1 (£ for ≤) or in the private use area (U+F0A3). */
const symbolCharacter = (char: string) => {
  const code = char.charCodeAt(0);
  return SYMBOL_ENCODING.get(code >= 0xF020 ? code - 0xF000 : code) ?? char;
};
/** The brackets and bars of WPS's equation font, which names no characters: one shape for both sides, the closing one mirrored. */
const WPS_BRACKETS = new Map([["\uF0EE", "()"], ["\uF0CB", "()"], ["\uF0F6", "[]"], ["\uF0F4", "||"]]);
/** Its equation space, the leaders of a contents page and the primes. */
const WPS_MARKS: Readonly<Record<string, string>> = { "\uEF02": " ", "\uF001": ".", "\uF00A": "′", "\uF00B": "″" };
const wpsFont = (name?: string) => /PMExtra/i.test(name ?? "");
/** Its tall brackets are printed in pieces, one over another: top, middles and foot. */
const WPS_TALL: readonly { codes: string; sides: string }[] = [{ codes: "\uF0E0\uF0E1\uF0E2", sides: "{}" }, { codes: "\uF0E8\uF0EA\uF0E9", sides: "[]" }];
/** Its arrow over a vector: a shaft and a head, or a short one over one letter. */
const WPS_ARROW = /^[\uF099\uF097\uF029]$/;
/** The tall brackets of WPS's equation font put together, and the letters it prints an arrow over read as vectors. */
function joinWpsShapes(runs: PdfRun[], fonts: PdfNativeGeometry["fonts"], body: number, upright: UprightTest): PdfRun[] {
  const pieces = runs.filter(run => run.item.str.trim().length === 1 && wpsFont(fonts?.[run.item.fontName]?.name));
  if (!pieces.length) return runs;
  const taken = new Set<PdfRun>(), read = new Map<PdfRun, PdfRun>();
  for (const { codes, sides } of WPS_TALL) for (const head of pieces.filter(run => run.item.str.trim() === codes[0])) {
    const rest = pieces.filter(run => codes.includes(run.item.str.trim()) && run !== head && !taken.has(run)
      && Math.abs(run.x - head.x) < 1 && run.y >= head.y - 1 && run.y <= head.y + head.height * 6).sort((a, b) => a.y - b.y);
    // Down to its foot: another bracket may stand under it.
    const foot = rest.findIndex(run => run.item.str.trim() === codes[2]);
    if (foot < 0 || rest.slice(0, foot).some(run => run.item.str.trim() === codes[0])) continue;
    const own = rest.filter(run => run.y <= rest[foot].y + 1), last = rest[foot];
    if (!own.some(run => run.item.str.trim() === codes[1])) continue;
    own.forEach(run => taken.add(run));
    // The pieces of a brace are as tall as half of it, its top one on the line; those of a bracket are of one size.
    const [y, top, bottom] = sides === "{}" ? [head.y, head.y - head.height * 1.05, head.y + head.height * .68]
      : [(head.y + last.y) / 2 - head.height * .06, head.y - head.height * .92, last.y + head.height * .08];
    read.set(head, { ...head, item: { ...head.item, str: sides[head.item.transform[0] < 0 ? 1 : 0] }, y, height: body, box: { top, bottom } });
  }
  for (const letters of runs) {
    if (!/^\s*[A-Za-z]{1,3}\s*$/.test(letters.item.str)) continue;
    const arrow = pieces.filter(run => WPS_ARROW.test(run.item.str.trim()) && !taken.has(run) && letters.y - run.y > run.height * .45 && letters.y - run.y < run.height * 1.1
      && run.x < letters.x + letters.width + run.height * .35 && run.x + run.width > letters.x);
    if (!arrow.some(run => run.item.str.trim() !== "\uF099")) continue;
    arrow.forEach(run => taken.add(run));
    read.set(letters, { ...letters, math: { prefix: "", latex: `\\overrightarrow{${runLatex(letters.item.str, upright(letters))}}` }, parts: [letters, ...arrow.map(run => ({ ...run, item: { ...run.item, str: "→" } }))], equation: true,
      box: { top: Math.min(...arrow.map(run => run.y - run.height * .5)), bottom: letters.y } });
  }
  return read.size ? runs.filter(run => !taken.has(run)).map(run => read.get(run) ?? run) : runs;
}
/** Every math letter in pairs of the same letter. */
const DOUBLED_MATH = /^(?:([\u{1D400}-\u{1D7FF}])\1|[^\u{1D400}-\u{1D7FF}])*$/u;

/**
 * WPS prints what is set in another font into gaps it leaves in a run, gaps a text layer gives as spaces: "( 3)" with
 * "±" printed in its gap, "AB C" with "′", "∠ =" with "1". Such a run is cut at each gap a run is printed in, so every
 * part keeps its own place and font, and the line reads "(±3)". MathType leaves them for scripts: "I R" with a small 3
 * after each letter is I₃R₃. The gaps are placed by the printed widths of the words between them; a run whose font
 * cannot measure them is left whole.
 */
function splitAtPrintedGaps(runs: PdfRun[], fonts: PdfNativeGeometry["fonts"]): PdfRun[] {
  return runs.flatMap(run => {
    const text = run.item.str, font = fonts?.[run.item.fontName];
    const words = [...text.matchAll(/\S+/g)];
    if (!font || words.length < 2) return [run];
    const script = (other: PdfRun) => other.height < run.height * .82 && other.y - run.y > -run.height * .75 && other.y - run.y < run.height * .6 && SCRIPT_TEXT.test(other.item.str.trim());
    const printed = runs.filter(other => other !== run && other.item.str.trim() && (Math.abs(other.y - run.y) < Math.min(other.height, run.height) * .25 || script(other))
      && other.x > run.x && other.x + other.width < run.x + run.width);
    if (!printed.length) return [run];
    const widths = words.map(word => font.measure(word[0], run.height));
    const share = (run.width - widths.reduce((sum, width) => sum + width, 0)) / (words.length - 1);
    if (!(share > 0)) return [run];
    // Each gap between words, as the run is printed: where it starts and the runs printed in it.
    const gaps = words.slice(1).map((_, at) => ({ at, left: run.x + widths.slice(0, at + 1).reduce((sum, width) => sum + width, 0) + share * at, runs: [] as PdfRun[] }));
    for (const other of printed) {
      const middle = other.x + other.width / 2;
      const gap = gaps.reduce((best, candidate) => Math.abs(candidate.left + share / 2 - middle) < Math.abs(best.left + share / 2 - middle) ? candidate : best);
      // Printed over a word rather than in a gap, it is not one of these.
      if (Math.abs(gap.left + share / 2 - middle) > Math.max(share, other.width) / 2 + run.height * .2) {
        if (script(other)) continue;
        return [run];
      }
      gap.runs.push(other);
    }
    const parts: PdfRun[] = [];
    let from = 0, x = run.x;
    for (const gap of gaps.filter(found => found.runs.length)) {
      const end = words[gap.at].index + words[gap.at][0].length, next = words[gap.at + 1].index;
      const until = Math.min(...gap.runs.map(other => other.x));
      parts.push({ ...run, item: { ...run.item, str: text.slice(from, end) }, x, width: until - x });
      from = next; x = Math.max(...gap.runs.map(other => other.x + other.width));
    }
    parts.push({ ...run, item: { ...run.item, str: text.slice(from) }, x, width: run.x + run.width - x });
    return parts;
  });
}

export interface PdfNativeReadingOptions { local?: boolean; spans?: [number, number][]; pass?: number }

/** Conservative, source-only eligibility. The model checks missing graphics,
 * tables and reading order separately before these references are accepted. */
export function extractPdfNativeText(content: Pick<TextContent, "items">, geometry: PdfNativeGeometry, pageNumber: number, images: ImportImage[] = [], options: PdfNativeReadingOptions = {}): NonNullable<ImportUnit["pdfText"]> {
  const page = positionPdfPage(content, geometry, pageNumber, images, !!options.local);
  return "candidate" in page ? page : readPdfLines(page, options);
}

function positionPdfPage(content: Pick<TextContent, "items">, geometry: PdfNativeGeometry, pageNumber: number, images: ImportImage[], local: boolean) {
  const result: NonNullable<ImportUnit["pdfText"]> = { candidate: false, reason: "文字层不足，使用视觉识别", blocks: [], lines: [], omittedMargins: [] };
  const tilted = (item: TextItem) => item.dir !== "ltr" || Math.abs(item.transform[1]) > .01 || Math.abs(item.transform[2]) > Math.abs(item.transform[3]) * .5;
  const items = content.items.filter((item): item is TextItem => "str" in item && !!item.str.trim()).filter(item => {
    const matrix = multiply(geometry.transform, item.transform), baseline = matrix[5];
    if (baseline > geometry.height * .9 && /^学科网[（(]北京[）)]股份有限公司$/.test(item.str.replace(/\s/g, ""))) { result.omittedMargins.push(item.str); return false; }
    if (local) {
      // A distributor's tracking code in tiny type at the edge of the page, and the binding margin's turned words.
      const size = Math.hypot(matrix[2], matrix[3]), x = matrix[4];
      if ((baseline > geometry.height * .94 || baseline < geometry.height * .06) && size < 6.5 && /^[\x21-\x7e]{12,}$/.test(item.str.trim())) { result.omittedMargins.push(item.str); return false; }
      if (tilted(item) && (x < geometry.width * .12 || x > geometry.width * .88)) { result.omittedMargins.push(item.str); return false; }
      if (!Number.isFinite(x + baseline + size + item.width) || size < 4 || x < -1 || x + item.width > geometry.width + 2) return false;
    }
    return true;
  });
  const plain = items.map(i => i.str).join("");
  // A separate key can be just a title and a few choices, far shorter than a page of questions.
  const shortKey = local && /^(?:参考答案|标准答案|答案|试题解析)\d{1,3}[.．、]/.test(plain.replace(/\s/g, ""));
  if (pdfTextLayerThin(plain) && !shortKey) return result;
  if (geometry.invisibleText || geometry.fullPageImage) return { ...result, reason: "整页图像或隐藏文字层，需核对扫描原稿" };
  let positioned: PdfRun[] = items.map(item => {
    const matrix = multiply(geometry.transform, item.transform), mirrored = item.transform[0] < 0;
    const wps = wpsFont(geometry.fonts?.[item.fontName]?.name), bracket = wps ? WPS_BRACKETS.get(item.str.trim())?.[mirrored ? 1 : 0] : undefined;
    if (wps) item = { ...item, str: item.str.replace(/[\uEF02\uF001\uF00A\uF00B]/g, mark => WPS_MARKS[mark]) };
    // A mirrored shape is set from its right edge.
    const run = { item, x: mirrored ? matrix[4] - item.width : matrix[4], y: matrix[5], height: Math.hypot(matrix[2], matrix[3]), width: item.width };
    // The space a run ends with is no part of what is printed: "= " does not reach over the fraction after it. Its
    // spaces share what its words leave.
    const ending = item.str.length - item.str.trimEnd().length;
    if (ending && !mirrored) {
      const words = geometry.fonts?.[item.fontName]?.measure(item.str.replace(/\s/g, ""), run.height) ?? 0;
      if (words > 0 && words < run.width) run.width -= (run.width - words) / item.str.match(/\s/g)!.length * ending;
    }
    if (!bracket) return run;
    // Drawn at .81 of the type it stands in and stretched to what it holds, around the middle of the line.
    const size = Math.hypot(matrix[0], matrix[1]) / .81;
    const box = run.height > size * 1.1 ? { top: run.y - run.height * .92, bottom: run.y + run.height * .08 } : undefined;
    return { ...run, item: { ...item, str: bracket }, y: run.y - run.height * .42 + size * .25, height: size, ...(box ? { box } : {}) };
  });
  // A horizontal baseline with a small shear is ordinary synthetic italic,
  // including punctuation. It does not change the page's reading order.
  if (Math.abs(geometry.transform[1]) > .01 || Math.abs(geometry.transform[2]) > .01 || items.some(tilted) || positioned.some(p => !Number.isFinite(p.x + p.y + p.width + p.height) || p.height < 4 || p.x < -1 || p.x + p.width > geometry.width + 2)) return { ...result, reason: "文字旋转、尺寸或坐标不可靠，使用视觉识别" };
  // A Symbol font read without its encoding; WPS prints Symbol's characters in its KingsoftSign.
  const symbolic = new Set(Object.entries(geometry.fonts ?? {}).filter(([, font]) => /symbol|kingsoftsign/i.test(font.name ?? "")).map(([id]) => id));
  if (symbolic.size) positioned = positioned.map(run => symbolic.has(run.item.fontName) && /[\u00A1-\u00F2\uF020-\uF0F2]/.test(run.item.str)
    ? { ...run, item: { ...run.item, str: run.item.str.replace(/[\u00A1-\u00F2\uF020-\uF0F2]/g, symbolCharacter) } } : run);
  positioned = splitAtPrintedGaps(positioned, geometry.fonts);
  // Some exports give every math letter of a font twice (𝑟𝑟 for one printed r). Where a font has it so throughout, it is one.
  const tally = new Map<string, { runs: number; doubled: number }>();
  for (const run of positioned) {
    if (!MATH_LETTER.test(run.item.str)) continue;
    const count = tally.get(run.item.fontName) ?? { runs: 0, doubled: 0 };
    count.runs++;
    if (DOUBLED_MATH.test(run.item.str)) count.doubled++;
    tally.set(run.item.fontName, count);
  }
  const doubled = new Set([...tally].filter(([, count]) => count.runs >= 3 && count.doubled === count.runs).map(([font]) => font));
  if (doubled.size) positioned = positioned.map(run => doubled.has(run.item.fontName) ? { ...run, item: { ...run.item, str: run.item.str.replace(/([\u{1D400}-\u{1D7FF}])\1/gu, "$1") } } : run);
  result.words = printedWords(positioned, geometry);
  result.scriptRegions = positioned.flatMap(base => {
    if (!/^[A-Za-zΑ-Ωα-ω]{1,3}$/.test(base.item.str.trim())) return [];
    const left = positioned.filter(part => part !== base && part.height < base.height * .8
      && part.x < base.x && part.x > base.x - base.height * 3
      && Math.abs(part.x + part.width - base.x) < base.height * .4
      && Math.abs(part.y - base.y) < base.height
      && /^[A-Za-zΑ-Ωα-ω\d +−–-]+$/.test(part.item.str));
    const above = left.filter(part => part.y < base.y - base.height * .25);
    const below = left.filter(part => part.y >= base.y - base.height * .25);
    if (above.length !== 1 || below.length !== 1) return [];
    const x = Math.max(0, Math.min(above[0].x, below[0].x) - base.height);
    const top = Math.max(0, Math.min(...[base, ...left].map(part => part.y - part.height)) - base.height * .5);
    const right = Math.min(geometry.width, base.x + base.width + base.height);
    const bottom = Math.min(geometry.height, Math.max(...[base, ...left].map(part => part.y)) + base.height * .5);
    const box = toThousandths([x, top, right - x, bottom - top], geometry);
    if (!box) return [];
    return [{ box,
      base: base.item.str.trim(), aboveLeft: above[0].item.str.trim(), belowLeft: below[0].item.str.trim() }];
  }).slice(0, 16);
  if (!local && /\d{1,3}\s*[-–—~～]\s*\d{1,3}\s*[A-H]{3,}/.test(plain)) return { ...result, reason: "集中答案表需要按题号展开，使用视觉识别" };
  const sizes = new Map<number, number>();
  for (const part of positioned) sizes.set(Math.round(part.height * 2) / 2, (sizes.get(Math.round(part.height * 2) / 2) ?? 0) + part.item.str.length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0][0];
  const upright = (run: PdfRun) => !(run.italic || geometry.fonts?.[run.item.fontName]?.italic || Math.abs(run.item.transform[2]) > .01);
  positioned = joinWpsShapes(positioned, geometry.fonts, body, upright);
  // Fractions, roots and systems an equation editor printed are settled by their bars and positions before scripts are read.
  const bars = geometry.formulaRules ?? geometry.rules;
  // A frame round the words, or a table's cell, is no line meeting a root sign in it.
  const rebuilt = rebuildPdfFormulas(positioned, bars, body, upright, geometry.width, geometry.paths?.filter(path => !geometry.boxes?.has(path)), geometry.signs);
  const usedBars = [...rebuilt.rules].map(index => bars[index]);
  // What a rebuilt root is drawn with, its strokes and bar or the whole sign as one shape, is no figure.
  const drawnRoots = rebuilt.marks.map(mark => [mark[0] - .6, mark[1] - .6, mark[2] + 2.4, mark[3] + 1.2] as Box);
  const inRoot = (path: Box) => drawnRoots.some(root => path[0] >= root[0] && path[1] >= root[1] && path[0] + path[2] <= root[0] + root[2] && path[1] + path[3] <= root[1] + root[3]);
  const settled = new Set(geometry.rules.flatMap((rule, index) => usedBars.some(bar => bar.every((value, at) => Math.abs(value - rule[at]) < .01)) ? [index] : []));
  let readable = rebuilt.runs;
  // Frames drawn round words, found before tables so that no table takes in a frame's edge or the lines under its words.
  const frameCandidates = pdfFrameAreas(geometry.rules.filter((_, index) => !settled.has(index)), geometry.paths ?? [], geometry, body);
  // Converting by rules keeps each figure as printed, its labels in it, and its pictures and lines with it.
  let figures: (PdfFigureArea & { crop: Box })[] = [];
  const inlineDrawn: [number, number][] = [];
  if (local) {
    const pictures = images.flatMap(image => image.pageBounds ? [[image.pageBounds[0] / 1000 * geometry.width, image.pageBounds[1] / 1000 * geometry.height, image.pageBounds[2] / 1000 * geometry.width, image.pageBounds[3] / 1000 * geometry.height] as Box] : []);
    const areas = pdfFigureAreas((geometry.paths ?? []).filter(path => !inRoot(path) && !usedBars.some(bar => bar.every((value, at) => Math.abs(value - path[at]) < .01))), pictures, readable, geometry, body, geometry.corners, geometry.paints);
    // A ruled table is cut whole, with whatever is drawn in its cells.
    const tables = pdfTableAreas(geometry.rules.filter((_, index) => !settled.has(index)), geometry.paths ?? [], readable, body, frameCandidates);
    const inTable = (box: Box) => tables.some(({ box: table }) => box[0] + box[2] / 2 > table[0] && box[0] + box[2] / 2 < table[0] + table[2] && box[1] + box[3] / 2 > table[1] && box[1] + box[3] / 2 < table[1] + table[3]);
    figures = [...tables, ...areas.filter(area => !area.inline && !inTable(area.box))].flatMap(area => {
      const crop = toThousandths(area.box, geometry, 1);
      return crop ? [{ ...area, crop }] : [];
    });
    // Formulas drawn in a line are cut from the page with it.
    inlineDrawn.push(...areas.filter(area => area.inline && !inTable(area.box)).map(area => [area.box[1], area.box[1] + area.box[3]] as [number, number]));
    // Its labels are printed in the figure; a caption naming its question says whose it is, and is not a line either.
    const own = (figure: PdfFigureArea) => [...figure.labels, ...figure.caption?.runs ?? []];
    const labels = new Set(figures.flatMap(figure => own(figure).flatMap(printedParts)));
    readable = readable.filter(run => !figures.some(figure => own(figure).includes(run)));
    positioned = positioned.filter(run => !labels.has(run));
    const inFigure = (box: Box) => figures.some(({ box: area }) => box[0] >= area[0] - 1 && box[1] >= area[1] - 1 && box[0] + box[2] <= area[0] + area[2] + 1 && box[1] + box[3] <= area[1] + area[3] + 1);
    geometry.rules.forEach((rule, index) => { if (inFigure(rule)) settled.add(index); });
    images = images.filter(image => !image.pageBounds || !inFigure([image.pageBounds[0] / 1000 * geometry.width, image.pageBounds[1] / 1000 * geometry.height, image.pageBounds[2] / 1000 * geometry.width, image.pageBounds[3] / 1000 * geometry.height]));
  }
  // Frames round words, for a conversion to keep as frames: a box in the body, a framed table in a question. Found
  // before anything sends the page to be read from its picture, which places what it reads in them too. One round a
  // table's cells, or round a figure's labels with no row of words across it, is not one.
  const ruled = pdfTableAreas(geometry.rules.filter((_, index) => !settled.has(index)), geometry.paths ?? [], readable, body, frameCandidates);
  // A table reaches into a frame by a blank's line under it at most; one over much of it is round the same cells.
  const overlaps = (frame: Box, table: Box) => Math.max(0, Math.min(frame[0] + frame[2], table[0] + table[2]) - Math.max(frame[0], table[0]))
    * Math.max(0, Math.min(frame[1] + frame[3], table[1] + table[3]) - Math.max(frame[1], table[1])) > frame[2] * frame[3] * .3;
  const frameBoxes = frameCandidates.filter(frame => !figures.some(({ box }) => box[0] <= frame[0] + 1 && box[1] <= frame[1] + 1 && box[0] + box[2] >= frame[0] + frame[2] - 1 && box[1] + box[3] >= frame[1] + frame[3] - 1))
    .filter(frame => !ruled.some(table => overlaps(frame, table.box)) && framesWords(frame, readable));
  const pageFrames = frameBoxes.map(frame => toThousandths(frame, geometry, 1)).filter((box): box is Box => !!box);
  // The rules a frame is drawn with are kept as the frame.
  const frameEdge = (rule: Box) => frameBoxes.some(frame => Math.abs(rule[0] - frame[0]) <= 3 && Math.abs(rule[2] - frame[2]) <= 6
    && (Math.abs(rule[1] - frame[1]) <= 2 || Math.abs(rule[1] - frame[1] - frame[3]) <= 2));
  if (pageFrames.length) result.frames = pageFrames.map(box => ({ box, refs: [] }));
  const runs = joinPdfEquations(attachPdfArrowConditions(settleRaisedEquations(attachPdfScripts(readable, geometry), body), geometry, body), run => geometry.fonts?.[run.item.fontName]?.name ?? "", upright);
  // A root sign drawn whose formula was not rebuilt is recognized with its row, as an unrebuilt "√" is.
  const roots = rebuilt.unsettled.map(root => [root[1], root[1] + root[3]] as [number, number]);
  const fractions = local ? baselineFractions(readable) : [];
  return { result, local, geometry, pageNumber, images, body, positioned, runs, roots, settled, figures, fractions,
    frameEdge, pageFrames, inlineDrawn, symbolic, bars, inRoot, usedBars };
}

type PositionedPdfPage = Extract<ReturnType<typeof positionPdfPage>, { runs: PdfRun[] }>;

/** A retry adds strips of the original to keep. The printed words, roots,
 * fractions and script positions have already been read from this page. */
function readPdfLines(page: PositionedPdfPage, options: PdfNativeReadingOptions): NonNullable<ImportUnit["pdfText"]> {
  const { local, geometry, pageNumber, images, body, positioned, roots, settled, figures, frameEdge, pageFrames,
    inlineDrawn, symbolic, bars, inRoot, usedBars } = page;
  const result: NonNullable<ImportUnit["pdfText"]> = { ...page.result, blocks: [], lines: [], omittedMargins: [...page.result.omittedMargins] };
  // Separating a printed label from its formula can splice the run list.
  const runs = page.runs.slice();
  const bands = pdfFormulaBands(runs, geometry, body, settled, local ? { spans: options.spans ?? [] } : undefined, [...roots, ...local ? [] : options.spans ?? []]);
  if (!bands) return { ...result, reason: "本页公式较多，使用视觉识别" };
  const banded = new Set(bands.flatMap(band => band.runs)), bandRules = new Set(bands.flatMap(band => [...band.rules]));
  const rows: PdfRun[][] = [];
  const level = (a: PdfRun, b: PdfRun, reach: number) => Math.abs(a.y - b.y) <= Math.min(a.height, b.height) * reach;
  const lined = runs.filter(run => !banded.has(run)).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const [index, item] of lined.entries()) {
    const row = rows.at(-1);
    // A letter of an equation set a little high opens the row, and its digits stand a little low: each is on the words'
    // line, unless a line too low for the row follows that it is level with.
    const low = () => level(row![0], item, .3) && level(row!.at(-1)!, item, .2)
      && !lined.slice(index + 1).some(next => level(next, item, .2) && !level(row![0], next, .3));
    if (row && (level(row[0], item, .2) || low())) row.push(item);
    else rows.push([item]);
  }
  // Some PDFs paint a full stop below the text baseline in a separate run.
  // Keep its horizontal position inside the sentence instead of appending
  // that punctuation-only physical row to the end of the preceding line.
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    if (!row.every(part => /^[.,;:!?，。；：！？]+$/.test(part.item.str.trim()))) continue;
    const target = rows.filter(other => other !== row && other.some(part => /[\p{L}\p{N}]/u.test(part.item.str))
      && row.every(punctuation => Math.abs(other[0].y - punctuation.y) <= Math.max(other[0].height, punctuation.height) * 1.1
        && other.some(part => Math.abs(part.x + part.width - punctuation.x) <= punctuation.height * .6)))
      .sort((a, b) => Math.abs(a[0].y - row[0].y) - Math.abs(b[0].y - row[0].y))[0];
    if (target) { target.push(...row); rows.splice(index, 1); }
  }
  // An equation set raised into a gap of the line below it, its fraction reaching down into that line, belongs there.
  const rowTop = (row: PdfRun[]) => Math.min(...row.map(run => run.box?.top ?? run.y - run.height));
  const rowBottom = (row: PdfRun[]) => Math.max(...row.map(run => run.box?.bottom ?? run.y));
  for (let index = rows.length - 2; index >= 0; index--) {
    const raised = rows[index], line = [...rows[index + 1]].sort((a, b) => a.x - b.x);
    const from = Math.min(...raised.map(run => run.x)), to = Math.max(...raised.map(run => run.x + run.width)), height = Math.max(...line.map(run => run.height));
    if (raised.some(run => /\p{Script=Han}/u.test(run.item.str)) || !raised.some(run => run.math || /[=＝+−<>≤≥]/.test(run.item.str))) continue;
    if (!(rowBottom(raised) > rowTop(line) + height * .3 && raised[0].y < line[0].y - height * .2 && raised[0].y > line[0].y - height * 1.6)) continue;
    const before = line.filter(run => run.x + run.width <= from + 1), after = line.filter(run => run.x >= to - 1);
    if (before.length + after.length !== line.length || !before.length || (after.length ? after[0].x - to : from - (before.at(-1)!.x + before.at(-1)!.width)) > height * 2) continue;
    rows[index + 1].push(...raised.map(run => ({ ...run, y: line[0].y })));
    rows.splice(index, 1);
  }
  if (rows.length > 120) return { ...result, reason: "本页文字片段过于密集，使用视觉识别" };
  const usedRules = new Set<number>();
  // Where a page prints its question numbers as runs of their own ("2." then "在平面…"), "1." then "36 的平方根" is
  // question 1, not the decimal 1.36.
  const numberRun = (run?: PdfRun) => !!run && !run.math && /^\d{1,3}[.．]$/.test(run.item.str.trim());
  const separateNumbers = rows.filter(row => row.length > 1 && numberRun(row[0])).length >= 2;
  const proseLeft = Math.min(...rows.filter(row => row.map(part => part.item.str).join("").length > 50).map(row => Math.min(...row.map(part => part.x))));
  let unhandledStyle = false, rowTrouble = false;
  // Rows whose type or lines the reading cannot keep: converting by rules cuts them from the page instead.
  const troubled: [number, number][] = [];
  const trouble = () => { unhandledStyle = true; rowTrouble = true; };
  /** A row without a Symbol font's characters is among the troubled ones. */
  let plainTrouble = false;
  // Formula strips keep their reading position between the native rows.
  const bandRows = new Map<PdfRun[], PdfFormulaBand>();
  for (const band of bands) {
    const at = rows.findIndex(row => row.length > 0 && row[0].y > band.bottom), placeholder: PdfRun[] = [];
    bandRows.set(placeholder, band);
    rows.splice(at < 0 ? rows.length : at, 0, placeholder);
  }
  const regions: { ref: string; text: string; box: Box; figure?: boolean; question?: string; table?: boolean; erase?: Box[] }[] = [];
  for (const [index, row] of rows.entries()) {
    const band = bandRows.get(row);
    if (band) {
      // Every glyph of the strip, scripts included, in printed lines: the recognized formula must use exactly these. The
      // conditions over an arrow in the strip were folded into it; they are printed in the strip too, if above its lines.
      const labels = new Set(band.labels?.flatMap(printedParts));
      const parts = [...new Set([...positioned.filter(part => part.y - part.height / 2 >= band.top - .5 && part.y - part.height / 2 <= band.bottom + .5),
        ...band.runs.flatMap(run => run.parts ?? [])].map(part => band.cut?.get(part) ?? part))].filter(part => !labels.has(part)).sort((a, b) => a.y - b.y);
      const printed: PdfRun[][] = [];
      for (const part of parts) {
        const line = printed.find(line => Math.abs(line[0].y - line[0].height / 2 - part.y + part.height / 2) <= body * .6);
        if (line) line.push(part); else printed.push([part]);
      }
      const text = printed.map(line => line.sort((a, b) => a.x - b.x).map(part => part.item.str).join(" ")).join("\n");
      // The strip is cut straight down after its labels, unless a line under one starts further left and would lose its
      // beginning: then each label is taken out of the picture where it stands.
      const starts = Math.min(...parts.map(part => part.x)), ends = Math.max(0, ...[...labels].map(label => label.x + label.width));
      const within = labels.size > 0 && starts < ends - 1;
      const left = Math.max(0, within ? 0 : ends && ends + .5, Math.min(starts, ...within ? [...labels].map(label => label.x) : []) - body * .5), right = Math.min(geometry.width, Math.max(...parts.map(part => part.x + part.width)) + body * .5);
      const from = Math.max(0, Math.min(band.top, ...parts.map(part => part.y - part.height)) - body * .3), to = Math.min(geometry.height, Math.max(band.bottom, ...parts.map(part => part.y)) + body * .3);
      const ref = `pdf_${pageNumber}_formula_${regions.length + 1}`;
      const box = toThousandths([left, from, right - left, to - from], geometry);
      if (!box) continue;
      result.blocks.push({ type: "paragraph", attrs: { id: ref, spaceAfterPt: 0 }, content: [{ type: "text", text }] });
      result.lines.push({ ref, text, box });
      const erase = within ? [...labels].map(label => toThousandths([label.x - 1, label.y - label.height, label.width + 1, label.height * 1.25], geometry))
        .filter((box): box is Box => !!box) : undefined;
      regions.push({ ref, text, box, ...(erase ? { erase } : {}) });
      continue;
    }
    row.sort((a, b) => a.x - b.x);
    const x = row[0].x, right = Math.max(...row.map(i => i.x + i.width)), baseline = row[0].y, height = Math.max(...row.map(i => i.height));
    const text = row.map(i => i.item.str).join(" ");
    const marginText = text.replace(/\s+/g, " ").trim();
    // A page's number between dashes or dots; without them only its own number, set apart from the text above.
    const above = Math.max(0, ...rows.slice(0, index).flatMap(other => other.map(run => run.y)));
    const numbered = baseline > geometry.height * .9 && index === rows.length - 1
      && (/^([-—–−·•])\s*\d{1,4}\s*\1$/.test(marginText) || marginText === String(pageNumber) && baseline - height - above > body);
    if (numbered || (baseline > geometry.height * .9 && /^(?:第\s*\d+\s*页\s*(?:[（(]?\s*[/／，,|｜]?\s*共\s*\d+\s*页\s*[）)]?)?|Page\s*\d+\s*(?:of\s*\d+)?|\d+\s*[/／]\s*\d+|学科网[（(]北京[）)]股份有限公司)$/i.test(marginText)) || (baseline > geometry.height * .93 && /^.{1,100}第\s*\d+\s*页\s*[/／|｜]?\s*共\s*\d+\s*页$/.test(marginText))) {
      result.omittedMargins.push(text); continue;
    }
    const id = `pdf_${pageNumber}_line_${index + 1}`;
    const selectedRules = geometry.rules.map((box, i) => ({ box, i })).filter(({ box, i }) => !bandRules.has(i) && !settled.has(i) && Math.abs(box[1] - baseline) <= height * .35 && box[0] < right + height && box[0] + box[2] > x - height);
    const blanks = selectedRules.flatMap(({ box, i }) => {
      const inside = row.filter(p => p.x + p.width > box[0] + .5 && p.x < box[0] + box[2] - .5);
      if (inside.length === 1 && /^\d{1,3}$/.test(inside[0].item.str.trim()) && box[2] > inside[0].width * 1.8) {
        usedRules.add(i); return [{ item: inside[0], box, label: inside[0].item.str.trim() }];
      }
      return [];
    });
    // A blank typed as underscores with its number printed over it (__41__) is that numbered blank.
    const typedBlanks = new Map<PdfRun, { label: string; right: number }>(), overprinted = new Set<PdfRun>();
    for (let at = 0; at < row.length; at++) {
      if (!/^[_＿]{2,}$/.test(row[at].item.str.trim()) || overprinted.has(row[at])) continue;
      const line = [row[at]];
      for (let next = at + 1; next < row.length; next++) {
        const last = line.at(-1)!;
        if (/^[_＿]+$/.test(row[next].item.str.trim()) && row[next].x - (last.x + last.width) < height * .4) line.push(row[next]);
        else if (row[next].x > last.x + last.width + height * .4) break;
      }
      const from = line[0].x, to = Math.max(...line.map(part => part.x + part.width));
      const over = row.filter(part => !line.includes(part) && part.x + part.width / 2 > from && part.x + part.width / 2 < to);
      const label = over.sort((a, b) => a.x - b.x).map(part => part.item.str.trim()).join("");
      if (!over.length || !/^\d{1,3}$/.test(label)) continue;
      typedBlanks.set(line[0], { label, right: to });
      for (const part of [...line.slice(1), ...over]) overprinted.add(part);
    }
    // An empty printed rule on the line is a fill-in blank (第______周期).
    const emptyRules = selectedRules.filter(({ box, i }) => !usedRules.has(i) && box[2] >= height * 1.2
      && !row.some(part => Math.min(part.x + part.width, box[0] + box[2]) - Math.max(part.x, box[0]) > 1)).sort((a, b) => a.box[0] - b.box[0]);
    const columns: { x: number; right: number; content: ChalkLeeInlineNode[] }[] = [{ x, right: x, content: [] }];
    let inline = columns[0].content;
    let optionLabel = row[0].item.str.match(/^\s*([A-G])(?:[.．、:：)）]|\s*$)/)?.[1];
    let end = -Infinity;
    let previous: typeof row[number] | undefined;
    const emptyBlank = ({ box, i }: { box: Box; i: number }) => {
      usedRules.add(i);
      inline.push({ type: "blank", attrs: { id: `${id}_blank_rule_${i + 1}`, widthPt: Math.min(160, Math.max(20, box[2])) } });
      end = Math.max(end, box[0] + box[2]);
      columns.at(-1)!.right = Math.max(columns.at(-1)!.right, end);
    };
    for (const part of row) {
      if (overprinted.has(part)) continue;
      while (emptyRules.length && emptyRules[0].box[0] < part.x) emptyBlank(emptyRules.shift()!);
      // Font advances can overlap a neighboring punctuation glyph. Reject
      // duplicate/overprinted runs while allowing that small edge overlap.
      // Chinese layout squeezes adjacent punctuation (】（, ），) by up to half a character; that is not overprinting. A
      // stop before an opening bracket can both be squeezed, by nearly a whole character (4．（2分）). A Symbol font's
      // character over its neighbour is not where the text layer puts it, as some exports give it.
      const closing = /[】）」』，。．、；：！？]$/.test(previous?.item.str ?? ""), opening = /^[（【「『]/.test(part.item.str);
      const squeezed = closing || /^[（【「『，。、；：]/.test(part.item.str);
      const symbol = [part, ...previous ? [previous] : []].some(run => printedParts(run).some(printed => symbolic.has(printed.item.fontName)));
      if (end - part.x > height * (symbol ? .15 : closing && opening ? .9 : squeezed ? .6 : .45) || previous && Math.abs(previous.x - part.x) < .1 && previous.item.str === part.item.str) trouble();
      previous = part;
      // A missing dot is common in positioned option columns. Require both a
      // wide physical gap and the next consecutive label; prose is not split.
      const nextLabel = part.item.str.match(/^\s*([B-H])(?:[.．、:：)）\s]|$)/)?.[1];
      if (optionLabel && nextLabel === String.fromCharCode(optionLabel.charCodeAt(0) + 1) && part.x - end > height * 2.5) {
        columns.push({ x: part.x, right: part.x, content: [] });
        inline = columns.at(-1)!.content;
        optionLabel = nextLabel;
      }
      const joined = part.x - end <= height * .12 && !(separateNumbers && part === row[1] && numberRun(row[0]) && /^\d/.test(part.item.str));
      if (inline.length && !joined && !/^[.,;:!?，。；：！？]/.test(part.item.str) && !/[\s]$/.test((inline.at(-1) as { text?: string }).text ?? "")) inline.push({ type: "text", text: " " });
      end = part.x + part.width;
      columns.at(-1)!.right = Math.max(columns.at(-1)!.right, end);
      const typed = typedBlanks.get(part);
      if (typed) {
        inline.push({ type: "blank", attrs: { id: `${id}_blank_${typed.label}`, label: typed.label, widthPt: Math.min(160, Math.max(20, typed.right - part.x)) } });
        end = typed.right; columns.at(-1)!.right = Math.max(columns.at(-1)!.right, end); continue;
      }
      const blank = blanks.find(b => b.item === part);
      if (blank) { inline.push({ type: "blank", attrs: { id: `${id}_blank_${blank.label}`, label: blank.label, widthPt: Math.min(160, Math.max(20, blank.box[2])) } }); continue; }
      const marks: ChalkLeeMark[] = [{ type: "textStyle", attrs: { fontSizePt: Math.min(40, Math.max(6, part.height)) } }];
      const font = geometry.fonts?.[part.item.fontName];
      if (font?.bold) marks.push({ type: "bold" });
      if (font?.italic || Math.abs(part.item.transform[2]) > .01) marks.push({ type: "italic" });
      const crossed = selectedRules.some(({ box }) => Math.min(part.x + part.width, box[0] + box[2]) - Math.max(part.x, box[0]) > 1);
      const formula = inline.at(-1);
      if (part.math) {
        // An underline across a rebuilt formula is not represented; leave the page to visual recognition.
        if (crossed) trouble();
        if (part.math.prefix) inline.push({ type: "text", text: part.math.prefix, marks });
        if (!part.math.prefix && joined && formula?.type === "mathInline") formula.attrs.latex += part.math.latex;
        else inline.push({ type: "mathInline", attrs: { latex: part.math.latex } });
        continue;
      }
      // A formula continues into the next run without a gap: H₂ then O.
      let text = part.item.str;
      const head = joined && formula?.type === "mathInline" ? text.match(FORMULA_HEAD)?.[0] : undefined;
      if (head) {
        if (formula?.type === "mathInline") formula.attrs.latex += formulaText(head, !(font?.italic || Math.abs(part.item.transform[2]) > .01));
        text = text.slice(head.length);
        if (crossed) trouble();
        if (!text) continue;
      }
      const partialRules: Box[] = [];
      for (const { box, i } of selectedRules) {
        if (usedRules.has(i) && blanks.some(b => b.box === box)) continue;
        const overlap = Math.min(part.x + part.width, box[0] + box[2]) - Math.max(part.x, box[0]);
        if (overlap > part.width * .85) { marks.push({ type: "underline" }); usedRules.add(i); }
        else if (overlap > 1) {
          if (font && font.measure(part.item.str, part.height) > 0) { partialRules.push(box); usedRules.add(i); }
          else trouble();
        }
      }
      if (!partialRules.length || text !== part.item.str) inline.push({ type: "text", text, marks });
      else {
        const scale = part.width / font!.measure(part.item.str, part.height);
        let previousEdge = part.x, offset = 0;
        for (const character of part.item.str) {
          offset += character.length;
          const edge = part.x + font!.measure(part.item.str.slice(0, offset), part.height) * scale;
          const underlined = partialRules.some(box => Math.min(edge, box[0] + box[2]) - Math.max(previousEdge, box[0]) > (edge - previousEdge) * .7);
          const charMarks = underlined ? [...marks, { type: "underline" as const }] : marks;
          const last = inline.at(-1);
          if (last?.type === "text" && JSON.stringify(last.marks) === JSON.stringify(charMarks)) last.text += character;
          else inline.push({ type: "text", text: character, marks: charMarks });
          previousEdge = edge;
        }
      }
    }
    for (const rule of emptyRules) emptyBlank(rule);
    let sequence = 0;
    const centered = columns.length === 1 && Math.abs((x + right) / 2 - geometry.width / 2) < 12 && right - x < geometry.width * .65;
    for (const [columnIndex, column] of columns.entries()) {
      const sourceId = columns.length === 1 ? id : `${id}_column_${columnIndex + 1}`;
      const writingLine = column.content.every(node => node.type === "text") && /^[_\s]{40,}$/.test(column.content.map(node => node.type === "text" ? node.text : "").join("")) && column.right - column.x > geometry.width * .35;
      const indent = x - proseLeft;
      const indented = columns.length === 1 && !centered && indent >= height && indent <= height * 3 && right - x > geometry.width * .4;
      const block: ChalkLeeBlockNode = writingLine ? { type: "answerLines", attrs: { id: sourceId }, content: [{ type: "answerLine", attrs: { id: `${sourceId}_line` } }] }
        : { type: "paragraph", attrs: { id: sourceId, ...(centered ? { textAlign: "center" } : {}), ...(indented ? { firstLineIndentPt: indent } : {}), spaceAfterPt: 0 }, content: normalizeNumberedBlanks(column.content, () => `${id}_blank_${++sequence}`, true) };
      const split = splitWordSourceBlocks([block]);
      result.blocks.push(...split);
      for (const part of split) result.lines.push({ ref: part.attrs.id, text: wordSourceText(part), box: [column.x / geometry.width * 1000, Math.max(0, baseline - height) / geometry.height * 1000, (column.right - column.x) / geometry.width * 1000, height / geometry.height * 1000] });
    }
    if (rowTrouble) troubled.push([baseline - height, baseline]);
    if (rowTrouble && !row.some(part => printedParts(part).some(run => symbolic.has(run.item.fontName)))) plainTrouble = true;
    rowTrouble = false;
  }
  // Unmatched rules may be tables, writing lines, fractions, or partial
  // underlines. Keep the visual path until their semantics can be preserved.
  const unhandled = geometry.rules.filter((box, i) => !usedRules.has(i) && !bandRules.has(i) && !settled.has(i) && !frameEdge(box) && box[1] > geometry.height * .08 && box[1] < geometry.height * .9);
  // Bars too short to be rules of the text, left over by the formulas: by words, a root or a fraction is missing there.
  if (local) {
    // A long rule under no words, away from every line, separates parts or frames words read as they are.
    for (let at = unhandled.length - 1; at >= 0; at--) {
      const rule = unhandled[at];
      if (rule[2] >= body * 8 && !runs.some(run => run.x < rule[0] + rule[2] && run.x + run.width > rule[0] && rule[1] - run.y > -1 && rule[1] - run.y < body * .4)) unhandled.splice(at, 1);
    }
    const kept = (bar: Box) => usedBars.includes(bar) || inRoot(bar) || figures.some(({ box: area }) => bar[0] >= area[0] - 1 && bar[1] >= area[1] - 1 && bar[0] + bar[2] <= area[0] + area[2] + 1 && bar[1] <= area[1] + area[3] + 1)
      || [...banded].some(run => run.x <= bar[0] + 1 && run.x + run.width >= bar[0] + bar[2] - 1 && (run.box?.top ?? run.y - run.height) - 1 <= bar[1] && (run.box?.bottom ?? run.y) + 1 >= bar[1]);
    for (const bar of bars.filter(found => found[2] < 8 && !kept(found)))
      if (runs.some(run => !banded.has(run) && run.x < bar[0] + bar[2] && run.x + run.width > bar[0] && Math.abs(run.y - run.height / 2 - bar[1]) < body))
        unhandled.push(bar);
  }
  const drawnLeft = inlineDrawn.filter(([from, to]) => !(options.spans ?? []).some(([start, end]) => start <= from + .5 && end >= to - .5));
  if (unhandledStyle || unhandled.length || drawnLeft.length) {
    // Converting by rules cuts those rows from the page, as it does a formula, and reads the rest again.
    if (local && (options.pass ?? 0) < 3) return readPdfLines(page,
      { local, pass: (options.pass ?? 0) + 1, spans: [...options.spans ?? [], ...troubled, ...drawnLeft, ...unhandled.map(box => [box[1] - body * .7, box[1] + body * .7] as [number, number])] });
    // A row with a Symbol font's characters was recognized from the page while they could not be read. Where its words
    // or a bar printed with them cannot be put together, it still is, and the rest of the page keeps its text.
    const withSymbols = (rule: Box) => runs.some(run => printedParts(run).some(part => symbolic.has(part.item.fontName))
      && run.x < rule[0] + rule[2] + body && run.x + run.width > rule[0] - body && Math.abs(run.y - run.height / 2 - rule[1]) < body);
    if (!local && (options.pass ?? 0) < 3 && !plainTrouble && !drawnLeft.length && unhandled.every(withSymbols)) return readPdfLines(page,
      { pass: (options.pass ?? 0) + 1, spans: [...options.spans ?? [], ...troubled, ...unhandled.map(box => [box[1] - body * .7, box[1] + body * .7] as [number, number])] });
    return { ...result, reason: "存在未能可靠保留的线条、下划线或重叠文字，使用视觉识别" };
  }
  if ((!local && images.length > 12) || images.some(image => !image.pageBounds)) return { ...result, reason: "原图数量或位置不能可靠对应，使用视觉识别" };
  // Preserve an explicit new paragraph, but join an unindented continuation
  // that starts in the middle of an English sentence before freezing refs.
  const bodyWidth = body / geometry.width * 1000;
  // A formula's strip is cut half a character wider than what is printed; one opening with a label is no measure of the edge.
  const strips = new Set(regions.flatMap(region => region.figure || region.table ? [] : [region.ref])), labelled = new Set(regions.flatMap(region => region.erase ? [region.ref] : []));
  const reachesEdge = (box: Box) => box[0] + box[2] >= Math.max(...result.lines.filter(line => !labelled.has(line.ref) && line.box[0] <= box[0] + bodyWidth && line.box[0] + line.box[2] > box[0] + box[2] / 2)
    .map(line => line.box[0] + line.box[2] - (strips.has(line.ref) ? bodyWidth * .5 : 0))) - bodyWidth * 1.5;
  // The last printed line of each block, as lines are joined.
  const tails = result.lines.map(line => ({ box: line.box, first: true }));
  for (let index = 1; index < result.blocks.length; index++) {
    const previous = result.blocks[index - 1], current = result.blocks[index];
    const a = result.lines[index - 1].box, b = result.lines[index].box, tail = tails[index - 1].box;
    if (previous.type !== "paragraph" || current.type !== "paragraph" || previous.attrs.textAlign || current.attrs.textAlign
      || regions.some(region => region.ref === previous.attrs.id || region.ref === current.attrs.id)
      || current.attrs.firstLineIndentPt || b[1] < a[1] + a[3] * .5 || b[1] - a[1] - a[3] > b[3] * 1.5) continue;
    let joined = joinWrappedLines([previous, current]);
    // Converting by rules has no one to join the lines of a paragraph the page wrapped: a line run to the edge of its
    // column goes on in the next one set under it, unless that opens a question, an option or a part.
    // It may stand out under a number ("5." hanging) or in from the first line of an indented paragraph.
    const under = Math.abs(b[0] - tail[0]) <= bodyWidth || PART_START.test(wordSourceText(previous)) && b[0] > tail[0] && b[0] <= tail[0] + bodyWidth * 3
      || tails[index - 1].first && b[0] < tail[0] && b[0] >= tail[0] - bodyWidth * 2.5;
    const before = wordSourceText(previous).trimEnd(), after = wordSourceText(current).trimStart();
    if (joined.length !== 1 && local && reachesEdge(tail) && under && Math.abs(b[3] - tail[3]) < tail[3] * .25 && !PART_START.test(after) && !paragraphEndsAt(before, after)) {
      const space = /[A-Za-z0-9,.;:!?)]$/.test(before) && /^[A-Za-z0-9(]/.test(after);
      joined = [{ ...previous, content: mergeAdjacentBlanks(tidyWordInlines([...previous.content ?? [], ...space ? [{ type: "text" as const, text: " " }] : [], ...current.content ?? []])) }];
    }
    if (joined.length !== 1) continue;
    const left = Math.min(a[0], b[0]), top = a[1], right = Math.max(a[0] + a[2], b[0] + b[2]), bottom = b[1] + b[3];
    result.blocks.splice(index - 1, 2, joined[0]);
    result.lines.splice(index - 1, 2, { ref: joined[0].attrs.id, text: wordSourceText(joined[0]), box: [left, top, right - left, bottom - top] });
    tails.splice(index - 1, 2, { box: b, first: false });
    index--;
  }
  // Where a paragraph may run over from the page before or on to the next, joined when the pages are put together:
  // the last runs to the edge of its column unfinished, the first starts at the left edge with no number of its own.
  const textLines = result.lines.filter(line => !regions.some(region => region.ref === line.ref));
  const lastText = textLines.at(-1), firstText = textLines[0];
  const lastTail = lastText && tails[result.lines.indexOf(lastText)].box;
  const lastBlock = lastText && result.blocks.find(block => block.attrs?.id === lastText.ref), firstBlock = firstText && result.blocks.find(block => block.attrs?.id === firstText.ref);
  const runsOver = !!lastTail && lastBlock?.type === "paragraph" && !lastBlock.attrs.textAlign && reachesEdge(lastTail)
    && !paragraphEndsAt(wordSourceText(lastBlock), "") ? lastText.ref : undefined;
  const opensFlush = firstBlock?.type === "paragraph" && !firstBlock.attrs.textAlign && !firstBlock.attrs.firstLineIndentPt && !PART_START.test(wordSourceText(firstBlock))
    && firstText.box[0] <= Math.min(...textLines.map(line => line.box[0])) + bodyWidth ? firstText.ref : undefined;
  for (const image of images) {
    const ref = `${image.id}_native`, scale = Math.min(1, 420 / image.widthPt);
    const block: ChalkLeeBlockNode = { type: "image", attrs: { id: ref, assetId: image.id, widthPt: image.widthPt * scale, heightPt: image.heightPt * scale } };
    const at = result.lines.findIndex(line => line.box[1] > image.pageBounds![1]);
    const index = at < 0 ? result.lines.length : at;
    result.blocks.splice(index, 0, block);
    result.lines.splice(index, 0, { ref, text: wordSourceText(block), box: image.pageBounds! });
  }
  // Figures cut from the page with their labels, in reading order: a row of them side by side left to right, after
  // the row above.
  const figureRows: (typeof figures)[] = [];
  for (const figure of [...figures].sort((a, b) => a.box[1] - b.box[1])) {
    const row = figureRows.find(found => Math.min(found[0].box[1] + found[0].box[3], figure.box[1] + figure.box[3]) - Math.max(found[0].box[1], figure.box[1]) > Math.min(found[0].box[3], figure.box[3]) * .5);
    if (row) row.push(figure); else figureRows.push([figure]);
  }
  let count = 0;
  for (const row of figureRows) {
    const boxes = row.sort((a, b) => a.box[0] - b.box[0]).map(figure => figure.crop);
    const top = Math.min(...boxes.map(box => box[1])), end = Math.max(...boxes.map(box => box[1] + box[3]));
    const at = result.lines.findIndex(line => line.box[1] > top);
    // Beside lines of a sentence it is printed next to, it goes after them, not into the middle of the sentence, but
    // before a part, an option, a proof or a formula cut from the page (options, as likely as not) they lead up to.
    const beside = (line: (typeof result.lines)[number]) => Math.min(line.box[1] + line.box[3], end) - Math.max(line.box[1], top) > line.box[3] * .5
      && boxes.every(box => line.box[0] + line.box[2] <= box[0] || line.box[0] >= box[0] + box[2]);
    let place = at < 0 ? result.lines.length : at;
    while (place < result.lines.length && beside(result.lines[place]) && !PART_START.test(result.lines[place].text) && !regions.some(region => region.ref === result.lines[place].ref)) place++;
    for (const [index, figure] of row.entries()) {
      const ref = `pdf_${pageNumber}_figure_${++count}`, box = boxes[index], text = figure.labels.map(label => label.item.str).join(" ");
      result.blocks.splice(place + index, 0, { type: "paragraph", attrs: { id: ref, spaceAfterPt: 0 }, content: text ? [{ type: "text", text }] : [] });
      result.lines.splice(place + index, 0, { ref, text, box });
      regions.push({ ref, text, box, figure: true, ...(figure.caption ? { question: figure.caption.number } : {}), ...(figure.table ? { table: true } : {}) });
    }
  }
  // The lines each frame holds, for the conversion to keep together.
  const frames = pageFrames.map(box => ({ box, refs: result.lines.filter(line => {
    const x = line.box[0] + line.box[2] / 2, y = line.box[1] + line.box[3] / 2;
    return x > box[0] && x < box[0] + box[2] && y > box[1] && y < box[1] + box[3];
  }).map(line => line.ref) }));
  if (frames.length) result.frames = frames;
  // Strips still to recognize keep the page off every path that expects complete native text.
  result.candidate = result.blocks.length > 0 && !regions.length;
  result.reason = regions.length ? `有 ${regions.length} 处公式需要看图识别` : "原生文字及位置可用，等待版面核对";
  if (local) {
    const strips = regions.filter(region => !region.figure).length;
    const tables = figures.filter(figure => figure.table).length;
    result.local = { reason: `按规则读出，${strips} 处公式、${figures.length - tables} 幅图${tables ? `和 ${tables} 张表格` : ""}保留原样`, blocks: result.blocks, lines: result.lines, ...(regions.length ? { regions } : {}),
      ...(page.fractions.length ? { baselineFractions: page.fractions } : {}),
      ...(runsOver && result.blocks.at(-1)?.attrs?.id === runsOver ? { runsOver: true } : {}), ...(opensFlush && result.blocks[0]?.attrs?.id === opensFlush ? { opensFlush: true } : {}),
      ...(frames.length ? { frames } : {}) };
  }
  if (regions.length) result.regions = regions;
  return result;
}

/** PDF paths may extend beyond the crop box. Clip the padded edges before converting to page coordinates. */
function toThousandths([x, y, w, h]: Box, { width, height }: PdfNativeGeometry, padding = 0): Box | undefined {
  if (x >= width || y >= height || x + w <= 0 || y + h <= 0) return;
  const left = Math.max(0, x - padding) / width * 1000, top = Math.max(0, y - padding) / height * 1000;
  const right = Math.min(width, x + w + padding) / width * 1000, bottom = Math.min(height, y + h + padding) / height * 1000;
  if (right > left && bottom > top) return [left, top, right - left, bottom - top];
}

/**
 * Whether a frame holds words: two rows of type or more, one across at least two fifths of it, and a dozen and a half
 * letters at least. A figure's labels are not words, nor a table's heading, nor the one line of a title or label printed
 * in a frame of its own.
 */
function framesWords(frame: Box, runs: readonly PdfRun[]) {
  const inside = runs.filter(run => run.x >= frame[0] - 1 && run.x + run.width <= frame[0] + frame[2] + 1 && run.y > frame[1] && run.y - run.height * .5 < frame[1] + frame[3]);
  const rows = new Map<number, { left: number; right: number }>();
  for (const run of inside) {
    const key = Math.round(run.y / Math.max(4, run.height * .6));
    const row = rows.get(key);
    rows.set(key, row ? { left: Math.min(row.left, run.x), right: Math.max(row.right, run.x + run.width) } : { left: run.x, right: run.x + run.width });
  }
  // A figure's labels or a table's heading in a box are a few words; a framed passage is lines of them.
  const letters = inside.reduce((count, run) => count + (run.item.str.match(/[\p{Script=Han}A-Za-z0-9]/gu)?.length ?? 0), 0);
  return rows.size >= 2 && letters >= 16 && [...rows.values()].some(row => row.right - row.left >= frame[2] * .4);
}

/** A page as converting by rules reads it; undefined where its text layer cannot be read at all. */
export function readPdfPageByRules(content: Pick<TextContent, "items">, geometry: PdfNativeGeometry, pageNumber: number, images: ImportImage[] = []): NonNullable<ImportUnit["pdfText"]>["local"] {
  return extractPdfNativeText(content, geometry, pageNumber, images, { local: true }).local;
}
