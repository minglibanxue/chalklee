import { randomUUID } from "node:crypto";
import type { ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import type { ImportImage } from "../../shared/conversion/types";
import { chalkLeeColumnLayout } from "../../shared/document/columnLayout";

export type PictureRowSource = { units: { id: string; images: Pick<ImportImage, "id" | "pageBounds">[] }[] };

type Bounds = readonly [number, number, number, number];

/** What is printed under a picture and names it: "(1)", "(a)", "图6-12", "（第2题）". */
const LABEL = /^\s*(?:[（(]\s*[0-9a-zA-Z]{1,2}\s*[)）]|[⑴-⒇①-⑳]|图\s*\d+(?:\s*[-–—]\s*\d+)*(?:\s*[（(]\s*[a-z\d]\s*[)）])?|[（(]\s*第\s*\d+\s*题\s*图?\s*[)）])\s*[;；,，.。]?\s*$/;
/** "图22-1" under all of a row's pictures. */
const CAPTION = /^\s*图\s*\d+(?:\s*[-–—]\s*\d+)*\s*[;；,，.。]?\s*$/;
/** What a question's number takes of the line, and a cell of its own width on both sides, in points. */
const NUMBER_PT = 30, CELL_PT = 12;
/** Pictures made smaller than this to fit on one line are harder to read than one under another. */
const SMALLEST = .7;

/** The picture of a paragraph with nothing else in it. */
function pictureOf(block: any): any {
  if (block?.type !== "paragraph") return undefined;
  const content = (block.content ?? []).filter((node: any) => node.type !== "text" || node.text.trim());
  return content.length === 1 && content[0].type === "imageInline" ? content[0] : undefined;
}
const isLabel = (block: any) => block?.type === "paragraph" && !(block.content ?? []).some((node: any) => node.type === "imageInline" || node.type === "blank") && LABEL.test(importText(block));

/**
 * Pictures printed side by side, each with its label under it, are read one under another. Those of one printed row go
 * into a table without lines: the pictures, and under each its label. A caption of them all is centred under it. Labels may as well be printed before their
 * pictures, "(1) [picture] (2) [picture]": only where a picture comes first and each has a label after it is it plain
 * whose a label is. Parts that are questions of their own stay as they are.
 */
export function arrangePictureRows(document: ChalkLeeDocument, input: PictureRowSource): void {
  const printed = new Map<string, { page: string; bounds: Bounds }>();
  for (const unit of input.units) for (const image of unit.images) if (image.pageBounds) printed.set(image.id, { page: unit.id, bounds: image.pageBounds });
  const anchors = document.provenance?.anchors, lineWidth = chalkLeeColumnLayout(document.appearance.page).widthPt - NUMBER_PT;
  const copyAnchors = (from: string, to: string) => anchors?.push(...anchors.filter(anchor => anchor.nodeId === from).map(anchor => ({ ...anchor, nodeId: to })));

  const centred = (block: any) => ({ ...block, attrs: { ...block.attrs, textAlign: "center" } });
  const beside = (one: any, next: any) => {
    const a = printed.get(one.attrs.assetId), b = printed.get(next.attrs.assetId);
    if (!a || !b || a.page !== b.page) return false;
    const [x, y, w, h] = a.bounds, [left, top, , height] = b.bounds;
    return left >= x + w - 5 && Math.min(y + h, top + height) - Math.max(y, top) >= Math.min(h, height) * .5;
  };
  const table = (pairs: { picture: any; label: any }[]): any => {
    const widths = pairs.map(({ picture }) => pictureOf(picture).attrs.widthPt), room = lineWidth / pairs.length - CELL_PT;
    if (widths.some(width => !(width > 0))) return undefined;
    // All by as much, so that they keep their sizes to each other.
    const scale = Math.min(1, ...widths.map(width => room / width));
    if (scale < SMALLEST) return undefined;
    const id = () => `node_${randomUUID()}`;
    const smaller = (block: any) => ({ ...centred(block), content: block.content.map((node: any) => node.type !== "imageInline" || scale === 1 ? node : { ...node, attrs: { ...node.attrs,
      widthPt: Math.round(node.attrs.widthPt * scale * 100) / 100, ...(node.attrs.heightPt ? { heightPt: Math.round(node.attrs.heightPt * scale * 100) / 100 } : {}) } }) });
    const row = (blocks: any[]) => ({ type: "tableRow", attrs: { id: id() }, content: blocks.map(block => ({ type: "tableCell", attrs: { id: id() }, content: [block] })) });
    const made = { type: "table", attrs: { id: id(), borderless: true }, content: [row(pairs.map(pair => smaller(pair.picture))), row(pairs.map(pair => centred(pair.label)))] };
    copyAnchors(pairs[0].picture.attrs.id, made.attrs.id);
    return made;
  };

  const arrange = (blocks: any[]): any[] => {
    const arranged: any[] = [];
    for (let at = 0; at < blocks.length;) {
      const pairs: { picture: any; label: any }[] = [];
      for (let next = at; pictureOf(blocks[next]) && isLabel(blocks[next + 1]); next += 2) pairs.push({ picture: blocks[next], label: blocks[next + 1] });
      // A picture after the last label has that for its own, and so do all before it.
      if (pairs.length < 2 || isLabel(blocks[at - 1]) || pictureOf(blocks[at + pairs.length * 2])) {
        const taken = Math.max(1, pairs.length * 2);
        arranged.push(...blocks.slice(at, at + taken)); at += taken;
        continue;
      }
      for (let from = 0; from < pairs.length;) {
        let to = from + 1;
        while (to < pairs.length && beside(pictureOf(pairs[to - 1].picture), pictureOf(pairs[to].picture))) to++;
        const row = pairs.slice(from, to), made = row.length > 1 ? table(row) : undefined;
        arranged.push(...made ? [made] : row.flatMap(({ picture, label }) => [picture, label]));
        from = to;
      }
      at += pairs.length * 2;
      if (arranged[arranged.length - 1].type === "table" && blocks[at]?.type === "paragraph" && CAPTION.test(importText(blocks[at]))) arranged.push(centred(blocks[at++]));
    }
    return arranged;
  };
  const visit = (node: any): void => {
    if (!Array.isArray(node.content) || node.type === "paragraph" || node.type === "table") return;
    node.content.forEach(visit);
    if (node.content.some((block: any) => pictureOf(block))) node.content = arrange(node.content);
  };
  visit(document.content);
}
