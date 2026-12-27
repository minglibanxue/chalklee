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
/** Brackets and punctuation alone. */
const MARKS = /^[\s（）()【】，。、；：！？,.;:]+$/u;
/** Two pieces of one word: side by side with no gap, on a line or as a script and what it is set against. */
const joined = (a: PdfRun, b: PdfRun) => {
  const [x, y, width, height] = runBox(a), [left, top, wide, high] = runBox(b);
  return (Math.abs(left - x - width) < 1.5 || Math.abs(x - left - wide) < 1.5) && Math.min(y + height, top + high) - Math.max(y, top) > Math.min(height, high) * .5;
};
/** A line opening an answer or a solution, by its label. */
const SOLUTION = /^\s*(?:【|(?:解|证\s*明)\s*[:：]|(?:答\s*案|解\s*析)(?!\s*\p{Script=Han}))/u;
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
 * The page's lines of text. A line of text is words with what is printed close by on it; a label stands on its own, or
 * among other labels. Runs on one baseline, a letter set in italics a little off it too, are read across, apart where a
 * gap opens.
 */
function printedRows(runs: readonly PdfRun[], body: number) {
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
  // A script set against the words of a line, on a baseline of its own, is of that line.
  for (const run of runs) {
    if (!prose.has(run) && run.height < body * .85 && [...prose].some(word => word.height > run.height && Math.abs(run.x - word.x - word.width) < 2 && run.y > word.y - word.height && run.y < word.y + word.height * .5)) prose.add(run);
  }
  return { rows, prose };
}

/**
 * Colour printed behind words: the panel a handout sets its solutions on, however many formulas and few words are in it,
 * and the strip under a title, with the badge beside it. No figure, nor what joins the figures drawn on it into one.
 */
function wordBackings(paths: readonly Box[], rows: readonly PdfRun[][], page: { width: number; height: number }, body: number, paints?: ReadonlyMap<Box, string>): Set<Box> {
  const found = new Set<Box>(), filled = paths.filter(path => paints?.has(path) && path[3] >= body * 1.2);
  const words = (run: PdfRun[]) => run.map(item => item.item.str).join("");
  const on = (path: Box) => rows.map(row => row.filter(run => {
    const [x, y, width, height] = runBox(run), cx = x + width / 2, cy = y + height / 2;
    return cx > path[0] && cx < right(path) && cy > path[1] && cy < bottom(path);
  })).filter(row => row.length);
  for (const path of filled) {
    const strip = path[3] <= body * 3.2;
    if (path[2] < page.width * (strip ? .2 : .4)) continue;
    const lines = on(path);
    const solution = lines.some(line => SOLUTION.test(words(line)) && line[0].x < path[0] + path[2] * .25);
    if (solution || (strip ? lines.length && lines.every(line => Math.abs(line[0].y - lines[0][0].y) < body * .6) && (lines.map(words).join("").match(HAN)?.length ?? 0) >= 4
      : lines.reduce((count, line) => count + (words(line).match(HAN)?.length ?? 0), 0) > 16)) found.add(path);
  }
  // Word shades a paragraph line by line, or part by part: a short line, an empty one and a tall one round a formula or a
  // figure are shaded as wide as the others above and below them, or in their colour and filled with their words.
  for (let last = -1; last !== found.size;) {
    last = found.size;
    for (const path of filled) {
      if (found.has(path)) continue;
      if ([...found].some(other => near(path, other, 1) && Math.abs(other[0] - path[0]) < 2 && Math.abs(other[2] - path[2]) < 2)
        || path[3] <= body * 3.2 && [...found].some(other => paints!.get(other) === paints!.get(path)) && on(path).some(line => right(runBox(line.at(-1)!)) - line[0].x > path[2] * .6)) found.add(path);
    }
  }
  for (const strip of [...found].filter(path => path[3] <= body * 3.2)) for (const path of filled) {
    if (!found.has(path) && path[2] < strip[2] && Math.abs(path[1] - strip[1]) < body * .4 && Math.abs(path[3] - strip[3]) < body * .6 && near(path, strip, body * .6)) found.add(path);
  }
  return found;
}

/**
 * `paths`: everything drawn, in page points; `pictures`: the page's pictures; `runs`: its printed words, rebuilt
 * formulas included. Rules of the text (underlines, blanks, bars of fractions) are not figures by themselves, but join
 * the figure they touch, as an axis does.
 */
export function pdfFigureAreas(paths: readonly Box[], pictures: readonly Box[], runs: readonly PdfRun[], page: { width: number; height: number }, body: number,
  corners?: ReadonlyMap<Box, [number, number][]>, paints?: ReadonlyMap<Box, string>): PdfFigureArea[] {
  const { rows, prose } = printedRows(runs, body);
  const behind = wordBackings(paths, rows, page, body, paints);
  const seeds = [...paths.filter(box => !behind.has(box) && !textRule(box, page) && box[2] + box[3] >= 3), ...pictures];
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
  // Rules a figure is drawn with: an axis, the rows of a grid. A rail may end in a separate
  // short stroke. Join that part only at an aligned end, not every nearby underline.
  const rules = paths.filter(box => box[3] <= 1.5 && box[2] < page.width * .8);
  const rails: { area: Box; rule: Box }[] = [];
  for (const rule of rules) {
    const area = areas.find(found => near(found, rule, 1));
    if (!area) continue;
    Object.assign(area, union(area, rule));
    if (rule[2] > body * 2) rails.push({ area, rule });
  }
  for (const end of rules) {
    if (end[2] > body * 2) continue;
    const rail = rails.find(({ rule }) => Math.abs(end[1] - rule[1]) < .5
      && (Math.abs(right(end) - rule[0]) < 2 || Math.abs(end[0] - right(rule)) < 2));
    if (rail) Object.assign(rail.area, union(rail.area, end));
  }
  merge(body * .6);
  areas = areas.filter(box => box[2] >= body * 1.6 && box[3] >= body * 1.6 && box[2] * box[3] < page.width * page.height * .6);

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
    const labels = runs.filter(run => !captioning.has(run) && (inside(run) || !prose.has(run) && !MARKS.test(run.item.str) && near(box, runBox(run), body * .8)));
    // A word set in pieces, its scripts smaller, is a label whole ("+P(OC₂H₅)₃→" between two structures), with the marks
    // inside it and none that close it.
    const loose = runs.filter(run => !prose.has(run) && !captioning.has(run) && run.item.str.trim() && run.x > area[0] - body * 6 && run.x + run.width < right(area) + body * 6);
    for (let at = 0; at < labels.length; at++) {
      labels.push(...loose.filter(run => !labels.includes(run) && joined(labels[at], run)
        && (!MARKS.test(run.item.str) || loose.some(next => !labels.includes(next) && !MARKS.test(next.item.str) && joined(run, next)))));
    }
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
export function pdfTableAreas(rules: readonly Box[], paths: readonly Box[], runs: readonly PdfRun[], body: number, frames: readonly Box[] = []): PdfFigureArea[] {
  const groups: { box: Box; ys: number[]; gap: number; room: number }[] = [];
  // A frame's edges are not a table's rules, and rules on either side of one, in it and out of it, are not one table's.
  const edge = (rule: Box) => frames.some(frame => Math.abs(rule[0] - frame[0]) <= 3 && Math.abs(right(rule) - right(frame)) <= 3 && (Math.abs(rule[1] - frame[1]) <= 2 || Math.abs(rule[1] - bottom(frame)) <= 2));
  const roomOf = (rule: Box) => frames.reduce((found, frame, index) => rule[0] >= frame[0] - 1 && right(rule) <= right(frame) + 1 && rule[1] > frame[1] + 2 && rule[1] < bottom(frame) - 2
    && (found < 0 || frame[2] * frame[3] < frames[found][2] * frames[found][3]) ? index : found, -1);
  for (const rule of rules.filter(found => found[2] >= body * 4 && !edge(found)).sort((a, b) => a[1] - b[1])) {
    const room = roomOf(rule);
    const group = groups.find(found => found.room === room && rule[1] - bottom(found.box) < body * 12 && Math.min(right(rule), right(found.box)) - Math.max(rule[0], found.box[0]) > rule[2] * .8);
    if (group) { group.gap = Math.max(group.gap, rule[1] - bottom(group.box)); group.box = union(group.box, rule); group.ys.push(rule[1]); }
    else groups.push({ box: [...rule], ys: [rule[1]], gap: 0, room });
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

/**
 * Frames a page draws round words, in page points: two rules across the same width with a side joining them at each end
 * and nothing ruled across or down between them (a table's rows and columns would be), not going on above or below
 * (the rows of a table of one column), nor a rule going on sideways (a table ruled cell by cell); or one shape painted
 * round them as a box (one of `page.boxes`, square or rounded, not a circle or a curve), with a coloured edge or a tint,
 * and a title strip of another colour on it. Lines shaded one under another in one colour (`page.paints` gives each
 * painted shape's colour), shaded cells side by side and a box with a line down its middle are not frames. The
 * same frame drawn twice, an edge and its tint, is one; a frame inside another (a title strip in a box) is part of it.
 * Whether it holds words, and what they are, is for the reading to say.
 */
export function pdfFrameAreas(rules: readonly Box[], paths: readonly Box[], page: { width: number; height: number; paints?: ReadonlyMap<Box, string>; boxes?: ReadonlySet<Box> }, body: number): Box[] {
  const close = (a: number, b: number) => Math.abs(a - b) <= 3;
  const wide = rules.filter(rule => rule[2] >= body * 8);
  const sides = paths.filter(path => path[2] <= 1.5 && path[3] >= body * .8);
  const sideAt = (x: number) => sides.filter(side => close(side[0], x));
  /** How much of [from, to] the sides at x draw, and whether one goes on past either end. */
  const drawn = (x: number, from: number, to: number) => {
    const at = sideAt(x).filter(side => side[1] < to - 3 && bottom(side) > from + 3);
    // A side going on past a rule, or another starting at it, is a cell's of a table that goes on.
    const past = at.some(side => side[1] < from - 3 || bottom(side) > to + 3) || sideAt(x).some(side => close(side[1], to) || close(bottom(side), from));
    let covered = 0, reach = from;
    for (const side of [...at].sort((a, b) => a[1] - b[1])) {
      const start = Math.max(reach, side[1]), end = Math.min(to, bottom(side));
      if (end > start) { covered += end - start; reach = end; }
    }
    return { whole: covered >= (to - from) * .9, past };
  };
  /** Whether lines down its middle, one piece or a piece a row, run most of the way down a box: a table's column. */
  const column = (box: Box) => {
    const inside = sides.filter(side => side[0] > box[0] + 3 && side[0] < right(box) - 3 && side[1] < bottom(box) - 3 && bottom(side) > box[1] + 3);
    return inside.some(side => inside.filter(other => Math.abs(other[0] - side[0]) <= 1)
      .reduce((length, other) => length + Math.min(bottom(other), bottom(box)) - Math.max(other[1], box[1]), 0) >= box[3] * .5);
  };
  const frames: Box[] = [];
  for (const top of wide) {
    const below = wide.filter(other => other[1] > top[1] + body * 1.5 && close(other[0], top[0]) && close(right(other), right(top))).sort((a, b) => a[1] - b[1]);
    const end = below[0];
    if (!end) continue;
    const left = drawn(top[0], top[1], end[1]), rightSide = drawn(right(top), top[1], end[1]);
    if (!left.whole || !rightSide.whole || left.past || rightSide.past) continue;
    const box: Box = [top[0], top[1], top[2], end[1] - top[1]];
    // A rule across it between, closer than a row of type to one of them, divides a table's rows.
    const across = wide.some(rule => rule[1] > top[1] + 2 && rule[1] < end[1] - 2 && rule[0] <= top[0] + 3 && right(rule) >= right(top) - 3);
    // A rule going on from either end of its top or bottom is the next cell's, in a table ruled cell by cell.
    const goesOn = rules.some(rule => rule[2] >= body && (close(rule[1], box[1]) || close(rule[1], bottom(box))) && (close(rule[0], right(box)) || close(right(rule), box[0])));
    if (!across && !column(box) && !goesOn) frames.push(box);
  }
  const shapes = paths.filter(shape => shape[2] >= body * 8 && shape[3] >= 3 && (page.boxes?.has(shape) ?? true) && !textRule(shape, page));
  const stacked = (a: Box, b: Box) => close(a[0], b[0]) && close(right(a), right(b)) && (Math.abs(a[1] - bottom(b)) <= 1.5 || Math.abs(bottom(a) - b[1]) <= 1.5);
  const beside = (a: Box, b: Box) => close(a[1], b[1]) && close(bottom(a), bottom(b)) && (Math.abs(a[0] - right(b)) <= 1.5 || Math.abs(right(a) - b[0]) <= 1.5);
  for (const shape of shapes) {
    // Shapes side by side are a table's shaded cells.
    if (shapes.some(other => other !== shape && beside(other, shape))) continue;
    const joined = shapes.filter(other => other !== shape && stacked(other, shape));
    // Lines shaded one under another in one colour are paragraphs' shading, as Word prints it, not a frame;
    // a strip in another colour on top of a box is its title, and part of it.
    const colour = page.paints?.get(shape);
    if (colour && joined.some(other => page.paints?.get(other) === colour)) continue;
    const box = joined.reduce((whole, other) => union(whole, other), [...shape] as Box);
    // A line down its middle makes it a table drawn with a coloured edge.
    if (box[3] >= body * 2 && !column(box)) frames.push(box);
  }
  const within = (inner: Box, outer: Box) => inner[0] >= outer[0] - 3 && inner[1] >= outer[1] - 3 && right(inner) <= right(outer) + 3 && bottom(inner) <= bottom(outer) + 3;
  return frames.filter((frame, index) => leavesPageRoom(frame, page) && !frames.some((other, at) => at !== index && within(frame, other) && (!within(other, frame) || at < index)));
}

/** A frame that leaves the page room: not round the whole page or most of it, which marks the page, not some words. */
const leavesPageRoom = (frame: Box, page: { width: number; height: number }) => frame[3] < page.height * .7 && frame[2] < page.width * .98;
