import { randomUUID } from "node:crypto";
import type { ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import { chalkLeeColumnLayout } from "../../shared/document/columnLayout";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };
/** [left, top, width, height] in thousandths of the page's width and height. */
type Box = [number, number, number, number];
/** An item of a row, and its picture when it is one. */
type Piece = { block: Node; page: number; box: Box; picture?: Node };

/** Items of a row are set apart by a few characters at least; the words of one line, by a space. In thousandths of the page's width. */
const APART = 20;
/** A piece wider than about half the page is a line of words, not one item of a row. */
const WIDEST = 480;
/** How far the items of one column may start from each other. */
const ALIGNED = 40;
/** A reading's box may lie a little off its line: a fraction's may be no more than its bar. */
const SLACK = 3;
/** What a question's number takes of the line, and a cell of its own width on both sides, in points. */
const NUMBER_PT = 30, CELL_PT = 12;
/** Pictures made smaller than this to fit their columns are harder to read than one under another. */
const SMALLEST = .7;

const right = (box: Box) => box[0] + box[2];
const bottom = (box: Box) => box[1] + box[3];
const pictured = (node: Node): boolean => ["image", "imageInline", "graphic", "table"].includes(node.type) || (node.content ?? []).some(pictured);
/** An item says something: a word, a number or a formula, not just the "（ ）" printed at the end of a line. */
const says = (block: Node) => /[\p{L}\p{N}]/u.test(importText(block));
/** Words outside formulas. */
const worded = (node: Node): boolean => node.type === "text" ? /\p{L}/u.test(node.text ?? "") : (node.content ?? []).some(worded);
/** The picture of a paragraph with nothing else in it. */
function pictureOf(block: Node): Node | undefined {
  const content = (block.content ?? []).filter(node => node.type !== "text" || node.text?.trim());
  return block.type === "paragraph" && content.length === 1 && content[0].type === "imageInline" ? content[0] : undefined;
}
const across = (a: Box, b: Box) => Math.min(bottom(a), bottom(b)) - Math.max(a[1], b[1]);

/**
 * Items printed side by side, as a grid of sums to work out or of pairs to compare, are read one paragraph each and would
 * stand one under another. Where the places they were read at show rows of two or more items set well apart, and the
 * rows of a grid keep to the same columns, they go into a table without lines, one item to a cell, with the columns as
 * wide as printed. A picture is such an item beside formulas, as a sum and the diagram of it: beside words it is one
 * they wrap round, and so it is when the line before or after is printed beside it too. Pictures alone side by side,
 * lines of words and anything without a place on the page stay as they are.
 */
export function arrangeItemRows(document: ChalkLeeDocument): void {
  const anchors = document.provenance?.anchors;
  if (!anchors?.length) return;
  const places = new Map<string, { page: number; box: Box }>();
  for (const anchor of anchors) if (anchor.locator.kind === "pdf" && anchor.locator.page && anchor.locator.box && !places.has(anchor.nodeId)) places.set(anchor.nodeId, { page: anchor.locator.page, box: anchor.locator.box });
  const lineWidth = chalkLeeColumnLayout(document.appearance.page).widthPt - NUMBER_PT;

  const piece = (block: Node | undefined): Piece | undefined => {
    const picture = block && pictureOf(block);
    if (!block || !picture && !(block.type === "blockMath" ? says(block) : block.type === "paragraph" && block.content?.length && !pictured(block) && says(block))) return undefined;
    const place = places.get(block.attrs?.id);
    return place && place.box[2] > 0 && place.box[2] <= WIDEST ? { block, ...place, ...picture ? { picture } : {} } : undefined;
  };
  // A row of two items or more, its pictures beside formulas alone and no line before or after it printed beside them.
  const fits = (row: Piece[], around: { page: number; box: Box }[]) => {
    const pictures = row.filter(item => item.picture);
    if (row.length < 2 || !pictures.length) return row.length >= 2;
    if (pictures.length === row.length || row.some(item => !item.picture && worded(item.block))) return false;
    return !around.some(other => !row.some(item => item.box === other.box) && pictures.some(item => item.page === other.page && across(item.box, other.box) > other.box[3] / 2));
  };
  // The next item goes on the row when it starts well after the last one ends, on the same line.
  const beside = (row: Piece[], next: Piece) => {
    const last = row[row.length - 1], top = Math.min(...row.map(item => item.box[1])), low = Math.max(...row.map(item => bottom(item.box)));
    return next.page === last.page && next.box[0] >= right(last.box) + APART && next.box[1] <= low + SLACK && bottom(next.box) >= top - SLACK;
  };
  const table = (rows: Piece[][]): Node | undefined => {
    const widest = rows.reduce((most, row) => row.length > most.length ? row : most), lefts = widest.map(item => item.box[0]);
    // Each item under the column it starts at, in the order of the columns.
    const placed: (Piece | undefined)[][] = [];
    for (const row of rows) {
      const cells: (Piece | undefined)[] = Array(lefts.length).fill(undefined);
      let column = -1;
      for (const item of row) {
        const nearest = lefts.reduce((best, left, index) => Math.abs(left - item.box[0]) < Math.abs(lefts[best] - item.box[0]) ? index : best, 0);
        if (nearest <= column || Math.abs(lefts[nearest] - item.box[0]) > ALIGNED) return undefined;
        cells[column = nearest] = item;
      }
      placed.push(cells);
    }
    const steps = lefts.slice(1).map((left, index) => left - lefts[index]), step = steps.reduce((sum, value) => sum + value, 0) / steps.length;
    const lastWidest = Math.max(...placed.map(cells => cells[lefts.length - 1]).filter((item): item is Piece => !!item).map(item => item.box[2]));
    const shares = [...steps, Math.max(step, lastWidest + APART)], total = shares.reduce((sum, value) => sum + value, 0);
    const widths = shares.map(share => Math.round(lineWidth * share / total * 10) / 10);
    // Pictures all made smaller by as much, so that each fits its column and they keep their sizes to each other.
    const scale = Math.min(1, ...placed.flatMap(cells => cells.flatMap((item, column) => {
      const width: number | undefined = item?.picture?.attrs?.widthPt;
      return width && width > 0 ? [(widths[column] - CELL_PT) / width] : [];
    })));
    if (scale < SMALLEST) return undefined;
    const smaller = (item: Piece): Node => !item.picture || scale === 1 ? item.block : { ...item.block, content: item.block.content!.map(node => node !== item.picture ? node : { ...node, attrs: { ...node.attrs,
      widthPt: Math.round(node.attrs!.widthPt * scale * 100) / 100, ...node.attrs!.heightPt ? { heightPt: Math.round(node.attrs!.heightPt * scale * 100) / 100 } : {} } }) };
    const id = () => `node_${randomUUID()}`;
    const empty = (): Node => ({ type: "paragraph", attrs: { id: id() } });
    const made: Node = { type: "table", attrs: { id: id(), borderless: true, columnWidthsPt: widths },
      content: placed.map(cells => ({ type: "tableRow", attrs: { id: id() }, content: cells.map(item => ({ type: "tableCell", attrs: { id: id() }, content: [item ? smaller(item) : empty()] })) })) };
    const first = rows[0][0];
    const boxes = rows.flat().map(item => item.box), left = Math.min(...boxes.map(box => box[0])), top = Math.min(...boxes.map(box => box[1]));
    const box = [left, top, Math.max(...boxes.map(right)) - left, Math.max(...boxes.map(bottom)) - top].map(value => Math.round(value * 10) / 10) as Box;
    anchors.push({ nodeId: made.attrs!.id, sourceId: anchors.find(anchor => anchor.nodeId === first.block.attrs!.id)!.sourceId, locator: { kind: "pdf", page: first.page, box } });
    return made;
  };

  const arrange = (blocks: Node[]): Node[] => {
    const arranged: Node[] = [];
    for (let at = 0; at < blocks.length;) {
      // The rows of the items that follow one another here.
      const rows: Piece[][] = [];
      let next = at;
      for (let item = piece(blocks[next]); item; item = piece(blocks[++next])) {
        if (rows.length && beside(rows[rows.length - 1], item)) rows[rows.length - 1].push(item);
        else rows.push([item]);
      }
      if (next === at) { arranged.push(blocks[at++]); continue; }
      // The items of the other rows, and the lines just before and after them.
      const around = [...rows.flat(), ...[blocks[at - 1], blocks[next]].flatMap(block => places.get(block?.attrs?.id) ?? [])];
      // Rows of one item stay paragraphs; each run of rows of more becomes a table.
      for (let row = 0; row < rows.length;) {
        if (!fits(rows[row], around)) { arranged.push(...rows[row++].map(item => item.block)); continue; }
        let end = row;
        while (end < rows.length && fits(rows[end], around)) end++;
        const made = table(rows.slice(row, end));
        arranged.push(...made ? [made] : rows.slice(row, end).flat().map(item => item.block));
        row = end;
      }
      at = next;
    }
    return arranged;
  };
  const visit = (node: Node): void => {
    if (node.type === "questionStem" || node.type === "questionMaterial") { node.content = arrange(node.content ?? []); return; }
    node.content?.forEach(visit);
  };
  visit(document.content as Node);
}
