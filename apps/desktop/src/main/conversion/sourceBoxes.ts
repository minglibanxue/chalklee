import type { ChalkLeeBlockNode } from "@chalklee/format";
import type { ImportImage } from "../../shared/conversion/types";
import { wordSourceText } from "../../shared/conversion/wordSource";

/** A place on a page: [left, top, width, height] in thousandths of the page's width and height. */
export type PageBox = [number, number, number, number];
/** Words read with their place on the page: OCR's layout blocks, or a PDF's lines of type, which know their block. */
export interface PlacedText { text: string; box: PageBox; ref?: string }
/**
 * A row of print, [top, bottom] in thousandths of the page's height, how many pieces it holds (2 for two choices side by
 * side) and where each of them runs across the page, [left, right] in thousandths of its width.
 */
export type PageRow = [top: number, bottom: number, pieces?: number, spans?: [number, number][]];
/** The rows of print between two places across the page, in thousandths of its width. */
export type PageRows = (left: number, right: number) => PageRow[];

const key = (text: string) => text.normalize("NFKC").replace(/\[图片 [^\]]*\]/g, "").replace(/[^\p{L}\p{N}]/gu, "");
const SAMPLE = 6, LEAST = 4, SKIPPED = 3;

function union(boxes: readonly PageBox[]): PageBox | undefined {
  if (!boxes.length) return undefined;
  const left = Math.min(...boxes.map(box => box[0])), top = Math.min(...boxes.map(box => box[1]));
  const right = Math.max(...boxes.map(box => box[0] + box[2])), bottom = Math.max(...boxes.map(box => box[1] + box[3]));
  return [left, top, right - left, bottom - top].map(value => Math.round(Math.min(1000, Math.max(0, value)) * 10) / 10) as PageBox;
}

/** A half of a spread was read as a page of its own: its places, on the whole page the PDF prints. */
/** A box in thousandths of a unit's picture, in thousandths of its page: the same, or within the half of a spread the unit is. */
export const onSheet = (box: PageBox, region?: readonly number[]): PageBox => !region ? box
  : [(region[0] + box[0] / 1000 * region[2]) * 1000, (region[1] + box[1] / 1000 * region[3]) * 1000, box[2] * region[2], box[3] * region[3]];

/**
 * How a block's words and a reading's words go together: the reading is part of the block, as a paragraph over several
 * OCR blocks, or the block is part of the reading, as choices printed on one line. A later step may have put a word right,
 * so the opening words are enough.
 */
function fit(block: string, read: string): "inside" | "holds" | undefined {
  // A short block, as an answer's "【答案】C", is the reading that says just that.
  if (block === read) return "inside";
  if (read.length >= LEAST && block.includes(read)) return "inside";
  if (block.length >= LEAST && read.includes(block)) return "holds";
  if (read.length >= LEAST && block.includes(read.slice(0, SAMPLE))) return "inside";
  if (block.length >= LEAST && read.includes(block.slice(0, SAMPLE))) return "holds";
  return undefined;
}

/** The rows of print on a page's picture, a column at a time, each with the pieces of print set apart along it. */
export function pageInkRows(pixels: Uint8Array, size: { width: number; height: number }): PageRows {
  const found = new Map<string, PageRow[]>();
  const dark = (x: number, y: number) => { const at = (y * size.width + x) * 4; return pixels[at] + pixels[at + 1] + pixels[at + 2] < 380; };
  return (left, right) => {
    const from = Math.max(0, Math.floor(left / 1000 * size.width)), to = Math.min(size.width, Math.ceil(right / 1000 * size.width)), band = `${from}:${to}`;
    if (found.has(band)) return found.get(band)!;
    const least = Math.max(2, (to - from) * .004), rows: PageRow[] = [];
    // Pieces of one line are a character or two apart at most; choices printed side by side, several characters. A piece
    // narrower than a character is no choice: the ） a blank left on its own at the end of a stem.
    const pieces = (top: number, bottom: number) => {
      const apart = Math.max(12, (bottom - top) * 2.5), least = (bottom - top) * 1.2, spans: [number, number][] = [];
      let first = -1, last = -Infinity;
      const close = () => { if (first >= 0 && last - first + 1 >= least) spans.push([first / size.width * 1000, (last + 1) / size.width * 1000]); };
      for (let x = from; x < to; x++) {
        let inked = false;
        for (let y = top; y < bottom && !inked; y++) inked = dark(x, y);
        if (!inked) continue;
        if (x - last > apart) { close(); first = x; }
        last = x;
      }
      close();
      return spans;
    };
    let start = -1;
    for (let y = 0; y <= size.height; y++) {
      let ink = 0;
      if (y < size.height) for (let x = from; x < to && ink <= least; x++) if (dark(x, y)) ink++;
      const on = y < size.height && ink > least;
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        if (y - start >= 3) { const spans = pieces(start, y); rows.push([start / size.height * 1000, y / size.height * 1000, Math.max(1, spans.length), spans]); }
        start = -1;
      }
    }
    found.set(band, rows);
    return rows;
  };
}

const pieces = (row: PageRow) => row[2] ?? 1;
const slots = (rows: readonly PageRow[]) => rows.reduce((sum, row) => sum + pieces(row), 0);

/**
 * A block's rows shared out among the blocks OCR read together, in order. A row holding several pieces of print gives each
 * block one of them, as choices side by side; a run of single rows goes to the blocks before the next such row, those
 * blocks sharing it in proportion to their words, as a stem over three lines and the choices after it one a line.
 */
function shareRows(members: readonly { id: string; words: number }[], own: readonly PageRow[]): Map<string, [number, number, [number, number]?]> {
  const shared = new Map<string, [number, number, [number, number]?]>();
  let row = 0, used = 0;
  for (let index = 0; index < members.length;) {
    const left = members.length - index;
    if (row >= own.length) { for (const member of members.slice(index)) shared.set(member.id, [own[own.length - 1][0], own[own.length - 1][1]]); break; }
    if (pieces(own[row]) > 1) {
      // Each block on such a row is the piece of it that it is, left to right.
      const span = own[row][3]?.[used];
      shared.set(members[index].id, [own[row][0], own[row][1], span]);
      index++;
      if (++used >= pieces(own[row])) { row++; used = 0; }
      continue;
    }
    let end = row;
    while (end < own.length && pieces(own[end]) === 1) end++;
    // As many blocks as there are pieces in the rows after this run are left for them.
    const run = own.slice(row, end), count = Math.max(1, Math.min(left, left - slots(own.slice(end))));
    // Rows after it that the blocks after it do not need are its last block's, as a stem's last line with its （ ） set apart.
    let last = end;
    while (last < own.length && slots(own.slice(last + 1)) >= left - count) last++;
    const group = members.slice(index, index + count), total = group.reduce((sum, member) => sum + (member.words || 1), 0);
    let first = 0, sum = 0;
    group.forEach((member, at) => {
      sum += member.words || 1;
      let start: number, stop: number;
      if (run.length >= group.length) { start = first; stop = Math.min(run.length - (group.length - 1 - at), Math.max(first + 1, Math.round(sum / total * run.length))); }
      else { start = Math.floor(at * run.length / group.length); stop = start + 1; }
      shared.set(member.id, [run[start][0], (at === group.length - 1 ? own[last - 1] : run[stop - 1])[1]]);
      first = stop;
    });
    index += count;
    row = last;
  }
  return shared;
}

/**
 * OCR's blocks are often a little off, and one of them often holds several of a page's blocks: four choices and the
 * stem after them. Fitted to the rows of print, each block of words gets its own rows: a block's box covers the rows whose
 * middle is in it, rows no block or picture has go to the block next to them, a block with fewer pieces of print than
 * the blocks OCR read into it takes the row next to it from a neighbour that can spare it, and what a box holds is shared
 * out among its blocks.
 */
function fitToRows(groups: { box: PageBox; members: { id: string; words: number }[] }[], pictures: readonly PageBox[], rows: PageRows): Map<string, PageBox> {
  const fitted = new Map<string, PageBox>();
  const middle = (row: PageRow) => (row[0] + row[1]) / 2;
  const across = (a: PageBox, left: number, right: number) => Math.min(a[0] + a[2], right) - Math.max(a[0], left) > Math.min(a[2], right - left) * .5;
  const pictured = (box: PageBox, row: PageRow) => pictures.some(picture => middle(row) >= picture[1] && middle(row) <= picture[1] + picture[3] && across(picture, box[0], box[0] + box[2]));
  const placed = groups.map(group => {
    const all = rows(group.box[0], group.box[0] + group.box[2]);
    const tops = all.map(row => row[0]), pitches = tops.slice(1).map((top, at) => top - tops[at]).sort((a, b) => a - b);
    return { group, all, pitch: pitches[Math.floor(pitches.length / 2)] ?? 30,
      own: all.filter(row => middle(row) >= group.box[1] && middle(row) <= group.box[1] + group.box[3] && !pictured(group.box, row)) };
  });
  // A row is taken once any block across the same part of the page has it, whatever band it was found in.
  const overlaps = (a: PageRow, b: PageRow) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > (b[1] - b[0]) * .5;
  const taken = (box: PageBox, row: PageRow) => placed.some(other => across(other.group.box, box[0], box[0] + box[2]) && other.own.some(own => overlaps(own, row)));
  const away = (box: PageBox, row: PageRow) => Math.max(0, box[1] - row[1], row[0] - box[1] - box[3]);
  // Rows no block or picture has are lines OCR boxed in with something else, or left out: each goes to the nearest block,
  // as that block finds it across its own part of the page.
  const leftOver = placed.map(item => item.all.filter(row => !taken(item.group.box, row) && !pictured(item.group.box, row)));
  placed.forEach((item, index) => {
    for (const row of leftOver[index]) {
      const near = placed.filter(other => across(other.group.box, item.group.box[0], item.group.box[0] + item.group.box[2]))
        .sort((a, b) => away(a.group.box, row) - away(b.group.box, row))[0];
      if (near === item && away(item.group.box, row) <= item.pitch * 3) item.own.push(row);
    }
    item.own.sort((a, b) => a[0] - b[0]);
  });
  // Four choices on four rows need four rows: a box OCR drew over three of them takes the fourth from the stem next to it,
  // which keeps its other lines. A neighbour gives a row only where it has more pieces of print than blocks.
  const spare = (item: typeof placed[number], row: PageRow) => slots(item.own) - pieces(row) >= item.group.members.length;
  for (let moved = true, rounds = 0; moved && rounds < groups.length * 4; rounds++) {
    moved = false;
    placed.forEach((item, index) => {
      if (!item.own.length || slots(item.own) >= item.group.members.length) return;
      for (const other of [placed[index + 1], placed[index - 1]]) {
        if (!other?.own.length || !across(other.group.box, item.group.box[0], item.group.box[0] + item.group.box[2])) continue;
        const below = other === placed[index + 1], edge = below ? other.own[0] : other.own[other.own.length - 1];
        const gap = below ? edge[0] - item.own[item.own.length - 1][1] : item.own[0][0] - edge[1];
        if (gap < -1 || gap > item.pitch * 1.6 || !spare(other, edge)) continue;
        other.own.splice(below ? 0 : other.own.length - 1, 1);
        if (below) item.own.push(edge); else item.own.unshift(edge);
        moved = true;
        return;
      }
    });
  }
  // A box with more pieces of print than blocks may have taken the last line of the stem above, its （ ） set apart.
  placed.forEach((item, index) => {
    const before = placed[index - 1], first = item.own[0];
    if (!before?.own.length || !first || item.group.members.length < 2 || pieces(first) < 2 || slots(item.own) - pieces(first) < item.group.members.length) return;
    if (!across(before.group.box, item.group.box[0], item.group.box[0] + item.group.box[2]) || first[0] - before.own[before.own.length - 1][1] > item.pitch * 1.6) return;
    before.own.push(item.own.shift()!);
  });
  for (const { group, own } of placed) {
    if (!own.length) continue;
    for (const [id, [top, bottom, span]] of shareRows(group.members, own)) fitted.set(id, span ? [span[0], top, span[1] - span[0], bottom - top] : [group.box[0], top, group.box[2], bottom - top]);
  }
  return fitted;
}

/**
 * Where each block of a page lies on it, by its ref: a picture where it was cropped, words where the reading that placed
 * them put them, in reading order, fitted to the rows of print when the page's picture is there. A block no placed reading
 * has, as words a model wrote from the page alone, stays out and is found by its page.
 */
export function placeSourceBlocks(blocks: readonly ChalkLeeBlockNode[], images: readonly ImportImage[], placed: readonly PlacedText[], region?: readonly number[], rows?: PageRows): Record<string, PageBox> {
  const pictures = new Map(images.flatMap(image => image.pageBounds ? [[image.id, image.pageBounds as PageBox] as const] : []));
  const lines = placed.map(item => ({ ...item, key: key(item.text) })).filter(line => line.ref || line.key.length >= 2);
  const found = blocks.map(block => {
    const id = block.attrs.id, shown: PageBox[] = [], read: number[] = [];
    JSON.stringify(block, (name, value) => { if (name === "assetId" && pictures.has(value)) shown.push(pictures.get(value)!); return value; });
    return { id, words: key(wordSourceText(block)), shown, read, own: lines.flatMap((line, at) => line.ref === id ? [at] : []) };
  });
  let next = 0;
  for (const block of found) {
    if (block.own.length || block.words.length < 2) continue;
    for (let at = next, skipped = 0, matched = false; at < lines.length && skipped <= SKIPPED; at++) {
      const how = lines[at].ref ? undefined : fit(block.words, lines[at].key);
      if (!how) { if (matched) break; skipped++; continue; }
      // A line holding all of the block after lines that were part of it says it again: "3/7×1/2" printed on its own,
      // then "我发现，3/7÷2（ ）3/7×1/2" under it. It is the next block's.
      if (how === "holds" && matched) break;
      block.read.push(at); matched = true;
      // A line holding this block may hold the next one too.
      if (how === "holds") { next = at; break; }
      next = at + 1;
    }
    // Read out of order: anywhere on the page.
    if (!block.read.length) { const at = lines.findIndex(line => !line.ref && fit(block.words, line.key)); if (at >= 0) block.read.push(at); }
  }
  // Blocks OCR read together are shared out among the rows of print they cover.
  const groups = new Map<string, { box: PageBox; members: { id: string; words: number }[] }>();
  for (const block of found) if (block.read.length) {
    const name = block.read.join(","), group = groups.get(name) ?? { box: union(block.read.map(at => lines[at].box))!, members: [] };
    group.members.push({ id: block.id, words: block.words.length });
    groups.set(name, group);
  }
  const fitted = rows ? fitToRows([...groups.values()], [...pictures.values()], rows) : new Map<string, PageBox>();
  const result: Record<string, PageBox> = {};
  for (const block of found) {
    const words = block.own.length ? block.own.map(at => lines[at].box) : fitted.has(block.id) ? [fitted.get(block.id)!] : block.read.map(at => lines[at].box);
    const box = union([...words, ...block.shown]);
    if (box) result[block.id] = union([onSheet(box, region)])!;
  }
  return result;
}

/** A block split off another ("page_3_source_7_answer_2", "page_3_source_7_figure") is where the block it came from is. */
export function boxOfRef(boxes: Record<string, PageBox> | undefined, ref: string): PageBox | undefined {
  if (!boxes) return undefined;
  for (let end = ref.length; end > 0; end = ref.lastIndexOf("_", end - 1)) if (boxes[ref.slice(0, end)]) return boxes[ref.slice(0, end)];
  return undefined;
}
