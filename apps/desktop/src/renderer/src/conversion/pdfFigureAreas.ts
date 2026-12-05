import { questionCaptionNumber } from "../../../shared/conversion/questionAnchors";
import type { PdfRun } from "./pdfFormulaLayout";

type Box = [number, number, number, number];

/**
 * Where a page with a text layer prints its figures, from what it draws: lines, curves and shapes that are not rules of
 * the text, and its pictures, with the labels set on and around them (A, B, 北, the numbers of an axis). Converting by
 * rules keeps each as it is printed, cut from the page, instead of reading its labels as lines of text.
 *
 * A frame, a shaded paragraph or a table of words draws lines too; what holds words is not a figure. A caption naming
 * only its question ("第5题图") printed under it says whose it is, and is no part of it.
 */
export interface PdfFigureArea { box: Box; labels: PdfRun[]; inline?: boolean; caption?: { number: string; runs: PdfRun[] }; table?: boolean }

const HAN = /\p{Script=Han}/gu;
const WORD = /\p{Script=Han}{2}|[A-Za-z]{2,}[\s,.'’]+[A-Za-z]{2,}[\s,.'’]+[A-Za-z]{2,}/u;
const LATIN = /[A-Za-z]{3,}/g;
const right = (box: Box) => box[0] + box[2];
const bottom = (box: Box) => box[1] + box[3];
const near = (a: Box, b: Box, gap: number) => a[0] - gap < right(b) && b[0] - gap < right(a) && a[1] - gap < bottom(b) && b[1] - gap < bottom(a);
const union = (a: Box, b: Box): Box => {
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
  return [x, y, Math.max(right(a), right(b)) - x, Math.max(bottom(a), bottom(b)) - y];
};
const runBox = (run: PdfRun): Box => {
  const top = run.box?.top ?? run.y - run.height;
  return [run.x, top, run.width, (run.box?.bottom ?? run.y) - top];
};
/** Lines and markers of the text itself: a page-long rule or column line, a frame round the page. */
const textRule = (box: Box, page: { width: number; height: number }) => box[3] <= 1.5 || box[2] <= 1.5 && box[3] > page.height * .3 || box[2] > page.width * .5 && box[3] > page.height * .4;

/**
 * `paths`: everything drawn, in page points; `pictures`: the page's pictures; `runs`: its printed words, rebuilt
 * formulas included. Rules of the text (underlines, blanks, bars of fractions) are not figures by themselves, but join
 * the figure they touch, as an axis does.
 */
export function pdfFigureAreas(paths: readonly Box[], pictures: readonly Box[], runs: readonly PdfRun[], page: { width: number; height: number }, body: number,
  corners?: ReadonlyMap<Box, [number, number][]>): PdfFigureArea[] {
  const seeds = [...paths.filter(box => !textRule(box, page) && box[2] + box[3] >= 3), ...pictures];
  let areas = seeds.map(box => [...box] as Box);
  const merge = (gap: number) => {
    for (let changed = true; changed;) {
      changed = false;
      for (let at = 0; at < areas.length && !changed; at++) {
        for (let other = at + 1; other < areas.length; other++) {
          if (!near(areas[at], areas[other], gap)) continue;
          areas[at] = union(areas[at], areas[other]); areas.splice(other, 1); changed = true; break;
        }
      }
    }
  };
  merge(body * .6);
  // Rules a figure is drawn with: an axis, the rows of a grid.
  for (const rule of paths.filter(box => box[3] <= 1.5 && box[2] < page.width * .8)) {
    const area = areas.find(found => near(found, rule, 1));
    if (area) Object.assign(area, union(area, rule));
  }
  merge(body * .6);
  areas = areas.filter(box => box[2] >= body * 1.6 && box[3] >= body * 1.6 && box[2] * box[3] < page.width * page.height * .6);

  // A line of text is words with what is printed close by on it; a label stands on its own, or among other labels.
  // Runs on one baseline, a letter set in italics a little off it too, are read across, apart where a gap opens.
  const baselines: PdfRun[][] = [], rows: PdfRun[][] = [];
  for (const run of [...runs].sort((a, b) => a.y - b.y)) {
    const line = baselines.find(found => Math.abs(found[0].y - run.y) <= Math.min(found[0].height, run.height) * .3);
    if (line) line.push(run); else baselines.push([run]);
  }
  for (const line of baselines) {
    let row: PdfRun[] = [];
    for (const run of line.sort((a, b) => a.x - b.x)) {
      if (row.length && run.x - (row.at(-1)!.x + row.at(-1)!.width) >= body * 1.5) { rows.push(row); row = []; }
      row.push(run);
    }
    rows.push(row);
  }
  const prose = new Set(rows.filter(row => {
    const text = row.map(run => run.item.str).join("");
    return WORD.test(text) || /^\s*(?:[A-H]\s*[.．、]|[（(]?\d{1,3}[)）]?\s*[.．、)）])/.test(text);
  }).flat());
  const captions = rows.flatMap(row => {
    const number = questionCaptionNumber(row.map(run => run.item.str).join("").trim());
    return number ? [{ number, runs: row, box: row.map(runBox).reduce(union) }] : [];
  });
  const captioning = new Set(captions.flatMap(caption => caption.runs));

  const found: PdfFigureArea[] = [];
  for (const area of areas) {
    const inside = (run: PdfRun) => {
      const [x, y, width, height] = runBox(run), cx = x + width / 2, cy = y + height / 2;
      return cx > area[0] && cx < right(area) && cy > area[1] && cy < bottom(area);
    };
    let box: Box = [...area];
    // Brackets and punctuation outside it close a line of text; a figure is not labelled with them.
    const labels = runs.filter(run => !captioning.has(run) && (inside(run) || !prose.has(run) && !/^[\s（）()【】，。、；：！？,.;:]+$/u.test(run.item.str) && near(box, runBox(run), body * .8)));
    for (const label of labels) box = union(box, runBox(label));
    // A line of the figure reaching up or down to a line of text stops short of it: the cut takes no half of its words.
    for (const words of runs.filter(found => (prose.has(found) || captioning.has(found)) && !labels.includes(found) && found.x < right(box) && found.x + found.width > box[0])) {
      const [, y, , height] = runBox(words), middle = y + height / 2;
      if (middle < box[1] + 1 && y + height * 1.3 > box[1]) box = [box[0], y + height * 1.3, box[2], bottom(box) - y - height * 1.3];
      else if (middle > bottom(box) - 1 && y - height * .1 < bottom(box)) box = [box[0], box[1], box[2], y - height * .1 - box[1]];
    }
    // Words inside make it a frame, a shaded paragraph or a table of words.
    const han = labels.reduce((count, run) => count + (run.item.str.match(HAN)?.length ?? 0), 0);
    const latin = labels.reduce((count, run) => count + (run.math ? 0 : run.item.str.match(LATIN)?.length ?? 0), 0);
    if (han > 16 || latin > 8 || labels.filter(run => prose.has(run) && WORD.test(run.item.str)).length > 3) continue;
    // A formula drawn in part (a tall root, a long bar) in a line of text, the words running up to it, is no figure.
    const inline = box[3] < body * 3.6 && runs.some(run => {
      if (!prose.has(run) || labels.includes(run)) return false;
      const [x, y, width, height] = runBox(run), shared = Math.min(y + height, bottom(box)) - Math.max(y, box[1]);
      return shared > height * .5 && (Math.abs(x + width - box[0]) < body * 1.5 || Math.abs(x - right(box)) < body * 1.5);
    });
    found.push({ box, labels, ...(inline ? { inline } : {}) });
  }
  // Figures that came to overlap through their labels are one.
  for (let at = 0; at < found.length; at++) {
    for (let other = found.length - 1; other > at; other--) {
      if (!near(found[at].box, found[other].box, 0)) continue;
      found[at] = { box: union(found[at].box, found[other].box), labels: [...new Set([...found[at].labels, ...found[other].labels])] };
      found.splice(other, 1);
    }
  }
  // Each caption goes to the figure right above it. Figures printed side by side may have come together as one, a
  // caption under each: they part where nothing drawn or labelled runs between the captions.
  const owned = new Map<PdfFigureArea, typeof captions>();
  for (const caption of captions) {
    const middle = caption.box[0] + caption.box[2] / 2;
    const owner = found.filter(area => !area.inline && middle > area.box[0] - body && middle < right(area.box) + body && caption.box[1] > bottom(area.box) - body * .5
      && caption.box[1] - bottom(area.box) < body * 3).sort((a, b) => caption.box[1] - bottom(a.box) - (caption.box[1] - bottom(b.box)))[0];
    if (owner) owned.set(owner, [...owned.get(owner) ?? [], caption]);
  }
  for (const [area, named] of owned) {
    const parts = named.length === 1 ? [{ ...area, caption: { number: named[0].number, runs: named[0].runs } }]
      : apart(area, named.sort((a, b) => a.box[0] - b.box[0]), [...paths, ...pictures].filter(box => near(box, area.box, 0) && !textRule(box, page) || box[3] <= 1.5 && box[2] < page.width * .8 && near(box, area.box, 0)), corners);
    if (parts) found.splice(found.indexOf(area), 1, ...parts);
  }
  return found;
}

/**
 * Figures that came together as one, parted under their captions: each drawing (what is drawn touching) goes to the
 * caption whose middle is nearest its own, each label to the drawing it is set by. `undefined` where a drawing runs
 * under two captions, as an axis both share, or a caption is left with none.
 */
function apart(area: PdfFigureArea, captions: { number: string; runs: PdfRun[]; box: Box }[], drawn: Box[], corners?: ReadonlyMap<Box, [number, number][]>): PdfFigureArea[] | undefined {
  const drawings: Box[][] = [];
  for (const box of drawn) {
    const touching = drawings.filter(drawing => drawing.some(other => near(other, box, 1)));
    drawings.splice(0, drawings.length, ...drawings.filter(drawing => !touching.includes(drawing)), [box, ...touching.flat()]);
  }
  const middles = captions.map(caption => caption.box[0] + caption.box[2] / 2);
  const owner = (box: Box) => {
    const middle = box[0] + box[2] / 2;
    return middles.reduce((best, at, index) => Math.abs(at - middle) < Math.abs(middles[best] - middle) ? index : best, 0);
  };
  const pieces = captions.map(() => ({ boxes: [] as Box[], labels: [] as PdfRun[] }));
  const outlines = drawings.map(drawing => drawing.reduce(union));
  for (const outline of outlines) {
    if (middles.filter(middle => middle > outline[0] && middle < right(outline)).length > 1) return undefined;
    pieces[owner(outline)].boxes.push(outline);
  }
  if (pieces.some(piece => !piece.boxes.length)) return undefined;
  const gap = (a: Box, b: Box) => Math.max(0, a[0] - right(b), b[0] - right(a)) + Math.max(0, a[1] - bottom(b), b[1] - bottom(a));
  // A label is set by a corner of what it names, A by a point, x at an axis's end; a slanting line's outline takes in
  // empty corners, so it counts only for curves.
  const reach = (at: number, label: PdfRun) => Math.min(...drawings[at].flatMap(box => corners?.get(box)?.map(([x, y]) => gap([x, y, 0, 0], runBox(label))) ?? [gap(box, runBox(label))]));
  for (const label of area.labels) {
    const nearest = outlines.reduce((best, _, at) => reach(at, label) < reach(best, label) ? at : best, 0);
    pieces[owner(outlines[nearest])].labels.push(label);
  }
  return pieces.map((piece, at) => {
    const [x, y, width, height] = [...piece.boxes, ...piece.labels.map(runBox)].reduce(union), top = Math.max(y, area.box[1]);
    return { box: [x, top, width, Math.min(y + height, bottom(area.box)) - top], labels: piece.labels, caption: { number: captions[at].number, runs: captions[at].runs } };
  });
}

/**
 * Tables a page rules: horizontal rules one under another across the same width, with a column line between them
 * inside (a frame round words has its sides only). Converting by rules keeps each as printed, cut from the page with
 * its words (`labels`): read as lines, its cells would run together. So are lines printed to write on.
 */
export function pdfTableAreas(rules: readonly Box[], paths: readonly Box[], runs: readonly PdfRun[], body: number): PdfFigureArea[] {
  const groups: { box: Box; ys: number[]; gap: number }[] = [];
  for (const rule of rules.filter(found => found[2] >= body * 4).sort((a, b) => a[1] - b[1])) {
    const group = groups.find(found => rule[1] - bottom(found.box) < body * 12 && Math.min(right(rule), right(found.box)) - Math.max(rule[0], found.box[0]) > rule[2] * .8);
    if (group) { group.gap = Math.max(group.gap, rule[1] - bottom(group.box)); group.box = union(group.box, rule); group.ys.push(rule[1]); }
    else groups.push({ box: [...rule], ys: [rule[1]], gap: 0 });
  }
  return groups.flatMap(({ box, ys, gap }): PdfFigureArea[] => {
    if (ys.length < 2) return [];
    const area: Box = [box[0] - 1, box[1] - 1, box[2] + 2, box[3] + 2];
    const labels = runs.filter(run => {
      const [x, y, width, height] = runBox(run);
      return x + width / 2 > area[0] && x + width / 2 < right(area) && y + height / 2 > area[1] && y + height / 2 < bottom(area);
    });
    // A column line runs from rule to rule; the strokes of a drawing between two lines do not.
    const ruled = (y: number) => ys.some(at => Math.abs(at - y) < 2);
    const column = paths.some(path => path[2] <= 1.5 && path[3] >= body * .8 && path[0] > box[0] + 2 && path[0] < right(box) - 2 && ruled(path[1]) && ruled(bottom(path)));
    if (column && labels.length >= 2) return [{ box: area, labels, table: true }];
    // Rules close one under another with nothing between are lines to write on, kept as printed too.
    return !column && !labels.length && gap <= body * 4 && box[2] >= body * 8 ? [{ box: area, labels }] : [];
  });
}
