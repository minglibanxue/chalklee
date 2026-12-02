import type { ImportUnit } from "../../shared/conversion/types";
import { closestPrintedLine } from "./pdfTextFidelity";
import type { ImportTranscript } from "./transcript";

type Picture = ImportUnit["images"][number];
type Box = readonly number[];

/** A formula can be a picture too; it is read as one, and is hardly ever this tall. */
const LEAST_HEIGHT_PT = 36, LEAST_WIDTH_PT = 24;
/** A picture over a third of the page is its background, which the page's own image has. */
const BACKGROUND = 350_000;

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));

/**
 * Pictures of the PDF that no figure of the page's reading shows. OCR can read a drawing in a table as the words in it,
 * and leave nothing of the drawing. A picture cut into several figures is there when they show most of it. Formulas,
 * margins, backgrounds, what another page has in the same place (`others`), and a margin picture the reading leaves out
 * on purpose (`ignoredAssetIds`) are not looked for, nor is anything on a scan, where the page is the only picture.
 */
export function pdfMissingPictures(unit: ImportUnit, transcript: ImportTranscript, others: readonly ImportUnit[]): Picture[] {
  if (unit.scanned) return [];
  const shown = transcript.figures.flatMap(figure => {
    const box = figure.crop ?? unit.images.find(image => image.id === figure.assetId)?.pageBounds;
    return box ? [box] : [];
  });
  const used = new Set([...transcript.figures.map(figure => figure.assetId), ...transcript.ignoredAssetIds ?? []]);
  const repeated = (box: Box) => others.some(other => other.images.some(image => image.pageBounds?.every((value, at) => Math.abs(value - box[at]) < 8)));
  const missing = unit.images.filter(image => {
    const box = image.pageBounds;
    if (!box || image.id === unit.id || used.has(image.id) || image.heightPt < LEAST_HEIGHT_PT || image.widthPt < LEAST_WIDTH_PT) return false;
    const area = box[2] * box[3];
    return area <= BACKGROUND && box[1] + box[3] > 40 && box[1] < 960 && !repeated(box)
      && shown.reduce((sum, other) => sum + overlap(box, other), 0) < area * .5;
  });
  // The same picture drawn twice, or a part of one over it, is one.
  return missing.filter((image, index) => !missing.some((other, at) => at !== index && overlap(image.pageBounds!, other.pageBounds!) >= image.pageBounds![2] * image.pageBounds![3] * .8
    && (other.pageBounds![2] * other.pageBounds![3] > image.pageBounds![2] * image.pageBounds![3] || at < index)));
}

const han = (value: string) => value.normalize("NFKC").replace(/[^\p{Script=Han}]/gu, "");
/** An empty pair of brackets, where a picture printed in a line of words was. */
const EMPTY = /[（(]\s*[)）]/g;

/**
 * The reading with pictures it left out put back where they are printed, and the figures they are now:
 * - a row of them in the cells of a table's row, where OCR read only the words in them: most of those are not in the
 *   text layer, though a name in one can be in the question too;
 * - in a line of words, in its empty brackets where there are as many, or else after the words on its left, in place of
 *   the numbers OCR read in it;
 * - otherwise after what is printed above them, or first or last on a page with no words to go by.
 * `unsure` are those whose place is not certain.
 */
export function addMissingPictures(unit: ImportUnit, transcript: ImportTranscript, missing: readonly Picture[]): { transcript: ImportTranscript; added: string[]; unsure: string[] } {
  if (!missing.length) return { transcript, added: [], unsure: [] };
  const lines = transcript.markdown.split("\n"), figures = [...transcript.figures], added: string[] = [], unsure: string[] = [];
  const words = unit.pdfText?.words ?? [], layer = han(unit.text ?? "");
  let next = Math.max(0, ...figures.map(figure => Number(figure.id.replace(/\D/g, "")) || 0));
  const add = (image: Picture, sure: boolean) => {
    const id = `figure_${++next}`;
    figures.push({ id, assetId: image.id, alt: "" });
    added.push(id);
    if (!sure) unsure.push(id);
    return `[[${id}]]`;
  };
  const byPlace = (one: Picture, other: Picture) => one.pageBounds![1] - other.pageBounds![1] || one.pageBounds![0] - other.pageBounds![0];
  let left = [...missing].sort(byPlace);

  // Pictures side by side, and the one row of a table with as many cells, all with words that are only in pictures.
  for (const first of [...left]) {
    if (!left.includes(first)) continue;
    const [, y, , h] = first.pageBounds!, row = left.filter(image => Math.abs(image.pageBounds![1] + image.pageBounds![3] / 2 - y - h / 2) < h / 2).sort((a, b) => a.pageBounds![0] - b.pageBounds![0]);
    if (row.length < 2) continue;
    const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
    const rows = lines.flatMap((line, at) => {
      if (!/^\s*\|.*\|\s*$/.test(line) || /^[\s|:-]+$/.test(line)) return [];
      const cells = cellsOf(line);
      const inPictures = cells.filter(cell => han(cell) && !layer.includes(han(cell))).length;
      return cells.length === row.length && !cells.some(cell => cell.includes("[[")) && inPictures * 2 > cells.length ? [at] : [];
    });
    if (rows.length !== 1) continue;
    lines[rows[0]] = `| ${row.map(image => add(image, true)).join(" | ")} |`;
    left = left.filter(image => !row.includes(image));
  }

  // Pictures in a line of words, by the words printed on their left.
  const inLine = new Map<number, Picture[]>();
  for (const image of left) {
    const [x, y, , h] = image.pageBounds!, before = words.filter(({ box: [wx, wy, ww, wh] }) => wy + wh / 2 >= y && wy + wh / 2 <= y + h && wx + ww <= x + 6).sort((a, b) => b.box[0] - a.box[0])[0];
    const at = before ? closestPrintedLine(before.text, lines) : -1;
    if (at >= 0 && !lines[at].trim().startsWith("|")) inLine.set(at, [...inLine.get(at) ?? [], image]);
  }
  for (const [at, images] of inLine) {
    images.sort((a, b) => a.pageBounds![0] - b.pageBounds![0]);
    const fills = (lines[at].match(EMPTY) ?? []).length === images.length && !/[（(]\s*[)）]\s*$/.test(lines[at]);
    let used = 0;
    if (fills) lines[at] = lines[at].replace(EMPTY, () => `(${add(images[used++], true)})`);
    else {
      const read = lines[at].match(/(?<=\p{Script=Han})[\s\d()（）+\-−]*\d[\s\d()（）+\-−]*$/u)?.[0] ?? "";
      const kept = read && !(unit.text ?? "").replace(/\s/g, "").includes(read.replace(/\s/g, "")) ? lines[at].slice(0, -read.length) : lines[at];
      lines[at] = `${kept.trimEnd()} ${images.map(image => add(image, false)).join(" ")}`;
    }
    left = left.filter(image => !images.includes(image));
  }

  const places = left.map(image => {
    const [, top, , height] = image.pageBounds!, above = words.filter(word => word.box[1] + word.box[3] <= top + height * .3).sort((a, b) => b.box[1] - a.box[1]);
    for (const { text } of above.slice(0, 6)) {
      let at = closestPrintedLine(text, lines);
      if (at < 0) continue;
      while (lines[at].trim().startsWith("|") && lines[at + 1]?.trim().startsWith("|")) at++;
      return { image, at };
    }
    return { image, at: top < 500 ? -1 : lines.length - 1 };
  });
  const inserted = places.sort((a, b) => a.at - b.at || byPlace(a.image, b.image)).map(({ image, at }) => ({ at, text: add(image, false) }));
  // From the end, so the places before stay where they are.
  for (const { at, text } of inserted.reverse()) lines.splice(at + 1, 0, "", text, "");
  return { transcript: { ...transcript, markdown: lines.join("\n"), figures }, added, unsure };
}
