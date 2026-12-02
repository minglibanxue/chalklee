import type { PixelRect } from "./crop";
import { joinRects, type InkShape } from "./pageInk";

/** A stop or comma of a text, with how wide the print is up to it, in type heights, and how unsure that is. */
interface TextMark { at: number; kind: "stop" | "comma" | "dun" | "pair" | "decimal"; formula: boolean; along: number; unsure: number }
/** A small mark printed at the foot of a line, with how far along its block it is. */
interface PrintedMark { kind: "stop" | "comma" | "pair" | "unsure"; line: number; along: number; height: number }

const KINDS: Record<string, TextMark["kind"]> = { ".": "stop", "。": "stop", ",": "comma", "，": "comma", "、": "dun", ":": "pair", "：": "pair", ";": "pair", "；": "pair" };
/** The room each kind of mark takes, in type heights. */
const ROOM: Record<string, number> = { stop: .88, comma: .58, dun: .63, pair: .75, decimal: .4 };
/** What a mark without a partner costs, in print and in the text, and the most a distance can say for a pair and against it. */
const NO_TEXT = -1.4, NO_PRINT = -1.8, FOR = 3, AGAINST = -4;
/** How much worse the whole has to be without a pair for it to be sure. */
const SURE = 4;
/** A sentence does not end after these words. */
const GOES_ON = /(?:^|[,，.。;；:：])(?:所以|因此|因为|如果|但是|而且|那么|例如|首先|其次|然后|同样|于是|即)$/;
const HAN = /[㐀-鿿]/;

function textMarks(text: string): TextMark[] {
  const marks: TextMark[] = [];
  let along = 0, unsure = 0, formula = false;
  const add = (width: number, variance: number) => { along += width; unsure += variance; };
  for (const found of text.matchAll(/<\/?[a-z][^<>]{0,40}>|\\(?:times|div|equiv|square|bigcirc|cdots|ldots|dots)(?![a-zA-Z])|\\[a-zA-Z]+|\\[\s\S]|…+|\.{3,}|_{2,}|[\s\S]/gu)) {
    const [value] = found, at = found.index!;
    if (value === "$") formula = !formula;
    else if (/^\s$/.test(value) || /^<\/?[a-z]/.test(value)) continue;
    else if (/^\\(?:times|div|equiv|square|bigcirc|cdots|ldots|dots)$/.test(value) || /^[+\-−=×÷<>≡□○]$/.test(value)) add(1.24, .12);
    else if (/^(?:…+|\.{3,})$/.test(value)) add(1.3, .5);
    // How such a formula, a blank or a picture is set is not known: nothing is said about what it is between.
    else if (value.length > 1 || /[{}_^&\\￼]/.test(value)) add(1, 6);
    else if (KINDS[value]) {
      const kind = value === "." && /\d/.test(text[at - 1] ?? "") && /\d/.test(text[at + 1] ?? "") ? "decimal" : KINDS[value];
      marks.push({ at, kind, formula, along, unsure });
      add(ROOM[kind], .02);
    }
    else if (/[!！?？]/.test(value)) add(.75, .05);
    else if (HAN.test(value)) add(1.19, .004);
    else if (/\d/.test(value)) add(.85, .06);
    else if (/\p{L}/u.test(value)) add(1.1, .2);
    else if (/[()（）]/.test(value)) add(.6, .06);
    else if (/["'“”‘’]/.test(value)) add(.67, .04);
    else add(.8, .5);
  }
  marks.push({ at: text.length, kind: "decimal", formula, along, unsure });
  return marks;
}

interface Block { text: string; marks: TextMark[]; width: number; unsure: number; inside: InkShape[]; rows: PixelRect[] }

function blockOf(text: string, rect: PixelRect, shapes: readonly InkShape[], type: number): Block {
  const inside = shapes.filter(shape => {
    const x = shape.x + shape.width / 2, y = shape.y + shape.height / 2;
    return x > rect.x - 2 && x < rect.x + rect.width + 2 && y > rect.y - 2 && y < rect.y + rect.height + 4;
  });
  const marks = textMarks(text), end = marks.pop()!;
  const rows = joinRects(inside.filter(shape => shape.height > type * .55 && shape.height < type * 1.6), 1e6, -type * .15).map(row => row.rect).sort((a, b) => a.y - b.y);
  return { text, marks, width: end.along, unsure: end.unsure, inside, rows };
}

function printedMarks({ inside, rows }: Block, type: number, scale: number): PrintedMark[] {
  const large = inside.filter(shape => shape.height > type * .55 && shape.height < type * 1.6), reach = [0];
  for (const row of rows) reach.push(reach[reach.length - 1] + row.width / type / scale + .2);
  return inside.flatMap((shape): (PrintedMark & { x: number })[] => {
    if (shape.height < 3 || shape.height >= type * .5 || shape.width >= type * .4) return [];
    const feet = large.filter(other => Math.abs(other.x + other.width / 2 - shape.x) < type * 3.5 && shape.y > other.y - type * .2 && shape.y < other.y + other.height + type * .5)
      .map(other => other.y + other.height).sort((a, b) => a - b);
    const foot = feet[Math.floor(feet.length / 2)];
    if (foot === undefined || shape.y - foot <= type * -.55 || shape.y + shape.height - foot <= type * -.35 || shape.y + shape.height - foot >= type * .4) return [];
    const across = inside.filter(other => other !== shape && other.x < shape.x + shape.width && other.x + other.width > shape.x);
    // A character's own dot stands within its width, with its strokes beside it or over it.
    if (across.some(other => other.height > type * .3 && other.y < shape.y + shape.height && other.y + other.height > shape.y)) return [];
    const over = inside.filter(other => other !== shape && other.x < shape.x + shape.width + 1 && other.x + other.width > shape.x - 1
      && other.y + other.height / 2 < shape.y && other.y + other.height > shape.y - type * .95);
    // The lower part of ":" or ";" has the like of a stop over it and nothing else.
    const pair = over.length === 1 && over[0].width < type * .33 && over[0].height < type * .33 && over[0].y + over[0].height <= shape.y;
    if (over.length && !pair) return [];
    const middle = shape.y + shape.height / 2, line = rows.findIndex(row => row.y - type * .2 < middle && middle < row.y + row.height + type * .45);
    if (line < 0) return [];
    const height = shape.height / type, width = shape.width / type;
    const kind = pair ? "pair" : height <= .235 && width <= .27 ? "stop" : height >= .3 && height >= width * 1.15 ? "comma" : "unsure";
    return [{ kind, line, along: reach[line] + (shape.x - rows[line].x) / type / scale, height, x: shape.x }];
  }).sort((a, b) => a.line - b.line || a.x - b.x);
}

/** What the distance between two printed marks says for their being these two of the text, one after the other. */
function apart(one: PrintedMark, two: PrintedMark, first: TextMark, second: TextMark): number {
  const variance = .35 ** 2 + second.unsure - first.unsure + .6 * (two.line - one.line);
  if (variance > 4) return 0;
  // The first takes the room of what it looks like in print: the text's mark may be the wrong one.
  const room = (one.kind === "unsure" ? ROOM[first.kind] : ROOM[one.kind]) - ROOM[first.kind];
  const off = two.along - one.along - (second.along - first.along) - room;
  return Math.max(AGAINST, Math.min(FOR, Math.log(20 / Math.sqrt(2 * Math.PI * variance)) - off * off / (2 * variance)));
}

/** The best way to put the printed marks beside the text's, in order, and what it comes to; `without` is a pair not to make. */
function alignMarks(printed: readonly PrintedMark[], marks: readonly TextMark[], without = -1): { total: number; pairs: [number, number][] } {
  const n = printed.length, m = marks.length, score = new Float64Array(n * m).fill(-Infinity), back = new Int32Array(n * m).fill(-1);
  let total = NO_TEXT * n + NO_PRINT * m, end = -1;
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const here = i * m + j;
    if (here === without) continue;
    const a = printed[i].kind, b = marks[j].kind;
    let top = NO_TEXT * i + NO_PRINT * j;
    for (let k = Math.max(0, i - 4); k < i; k++) for (let l = Math.max(0, j - 4); l < j; l++) {
      const before = score[k * m + l];
      if (before === -Infinity) continue;
      const value = before + NO_TEXT * (i - k - 1) + NO_PRINT * (j - l - 1) + apart(printed[k], printed[i], marks[l], marks[j]);
      if (value > top) { top = value; back[here] = k * m + l; }
    }
    score[here] = top + (a === b || a === "unsure" || b === "decimal" ? .3 : a === "pair" || b === "pair" ? -1.5 : -.5);
    const value = score[here] + NO_TEXT * (n - 1 - i) + NO_PRINT * (m - 1 - j);
    if (value > total) { total = value; end = here; }
  }
  const pairs: [number, number][] = [];
  for (let at = end; at >= 0; at = back[at]) pairs.unshift([Math.floor(at / m), at % m]);
  return { total, pairs };
}

/**
 * The blocks of a page with commas that are printed as full stops put right. Some books end a sentence with a small "."
 * on the line, which every reading now and then takes for a comma: what it is shows in print, where a comma has a tail.
 * Which printed mark is which of the text's is told by how far apart they are, taken together over the block. Only a
 * mark between Chinese characters is changed, where doing without its pair makes the whole plainly worse, and only on a
 * page whose own full stops and commas, as the text has them too, are printed clearly apart in size.
 */
export function printedStops(blocks: readonly { text: string; rect: PixelRect }[], shapes: readonly InkShape[], type: number): string[] {
  const read = blocks.map(({ text, rect }) => blockOf(text, rect, shapes, type));
  // How much wider than usual this page is set, from its blocks of more than a line whose width is known well.
  const scales = read.filter(block => block.rows.length > 1 && block.width >= 25 && block.unsure <= block.width * .03 && !block.text.includes("\n"))
    .map(block => (block.rows.reduce((sum, row) => sum + row.width, 0) / type + .2 * (block.rows.length - 1)) / block.width).sort((a, b) => a - b);
  const scale = scales.length ? Math.min(1.35, Math.max(.8, scales[Math.floor(scales.length / 2)])) : 1;
  const stops: number[] = [], commas: number[] = [], wrong: { block: number; at: number; height: number }[] = [];
  read.forEach((block, index) => {
    const printed = printedMarks(block, type, scale), { marks } = block;
    if (!printed.length || !marks.length || printed.length * marks.length > 8000) return;
    const { total, pairs } = alignMarks(printed, marks);
    pairs.forEach(([i, j], order) => {
      const mark = printed[i], word = marks[j];
      if (word.kind !== "stop" && word.kind !== "comma" || word.formula) return;
      const before = pairs[order - 1], after = pairs[order + 1];
      const said = [...before ? [apart(printed[before[0]], mark, marks[before[1]], word)] : [], ...after ? [apart(mark, printed[after[0]], word, marks[after[1]])] : []];
      if (mark.kind === word.kind) {
        if (said.length && Math.min(...said) > -1 && Math.max(...said) >= 1) (word.kind === "stop" ? stops : commas).push(mark.height);
        return;
      }
      if (mark.kind !== "stop" || !said.length || Math.min(...said) <= -1 || Math.max(...said) < 1) return;
      const ahead = block.text.slice(0, word.at).replace(/\s/g, ""), behind = block.text.slice(word.at + 1).trimStart();
      if (!HAN.test(ahead.at(-1) ?? "") || behind && !HAN.test(behind[0]) || GOES_ON.test(ahead)) return;
      if (total - alignMarks(printed, marks, i * marks.length + j).total >= SURE) wrong.push({ block: index, at: word.at, height: mark.height });
    });
  });
  const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const texts = blocks.map(block => block.text);
  if (!stops.length || !commas.length || middle(commas) < middle(stops) * 1.4) return texts;
  for (const { block, at, height } of wrong.reverse()) {
    if (height > (middle(stops) + middle(commas)) / 2) continue;
    // As the block writes its other marks: "，" and "。", or "," and ".".
    texts[block] = texts[block].slice(0, at) + (texts[block][at] === "，" ? "。" : ".") + texts[block].slice(at + 1);
  }
  return texts;
}

/**
 * The rows of dots printed on lines of their own, as between the first and last of many sums, that no block has: each as
 * the text it stands for, with the comma after it. Readings pass them over, and dots this small are taken for specks.
 * `taken` are the blocks and pictures.
 */
export function dottedRows(shapes: readonly InkShape[], taken: readonly PixelRect[], type: number): { rect: PixelRect; text: string }[] {
  const dots = shapes.filter(shape => shape.height >= 3 && shape.width <= type * .34 && shape.height <= type * .34).sort((a, b) => a.x - b.x);
  const used = new Set<InkShape>();
  return dots.flatMap(first => {
    if (used.has(first)) return [];
    const row = [first];
    for (const next of dots) {
      const last = row[row.length - 1], gap = next.x - last.x - last.width;
      if (!used.has(next) && gap > 0 && gap < type * .5 && Math.abs(next.y + next.height / 2 - last.y - last.height / 2) <= type * .15) row.push(next);
    }
    const steps = row.slice(1).map((dot, index) => dot.x - row[index].x).sort((a, b) => a - b), step = steps[steps.length >> 1];
    if (row.length < 12 || steps[0] < step * .6 || steps[steps.length - 1] > step * 1.6) return [];
    row.forEach(dot => used.add(dot));
    const end = row[row.length - 1], top = Math.min(...row.map(dot => dot.y)), bottom = Math.max(...row.map(dot => dot.y + dot.height));
    const rect = { x: first.x, y: top, width: end.x + end.width - first.x, height: bottom - top };
    const middle = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    if (taken.some(box => middle.x > box.x && middle.x < box.x + box.width && middle.y > box.y - type * .2 && middle.y < box.y + box.height + type * .2)) return [];
    const comma = shapes.some(shape => shape.x > end.x + end.width && shape.x < end.x + end.width + type && shape.height >= type * .3 && shape.height < type * .5 && shape.width < type * .4
      && Math.abs(shape.y - top) < type * .5);
    return [{ rect, text: "…".repeat(Math.min(12, Math.round(row.length / 3))) + (comma ? "，" : "") }];
  });
}
