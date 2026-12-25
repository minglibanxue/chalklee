/** What a page shows and where, in points from its top left corner: how a reference is measured and a paper set beside it. */
export interface MeasuredRun { text: string; x: number; right: number; /** The baseline. */ y: number; size: number; font: string; bold: boolean; upright: boolean; color: string }
export interface MeasuredLook { color: string; gradient?: string[]; pattern?: boolean }
export interface MeasuredShape { /** Left, top, right, bottom. */ box: [number, number, number, number]; fill?: MeasuredLook; stroke?: MeasuredLook; lineWidth?: number; picture?: boolean }
export interface PageDrawing { width: number; height: number; runs: MeasuredRun[]; shapes: MeasuredShape[] }

/** Words set alike and next to each other on one line. */
export interface PagePiece { text: string; key: string; x: number; right: number; y: number; size: number; face: string; latin: string; bold: boolean; color: string; first: boolean }
/** A shape, a run of the same shape at even steps, or the many strokes of one small drawing. */
export interface PageMark extends MeasuredShape { times?: number; step?: [number, number]; strokes?: number }
export interface PageMeasure { width: number; height: number; pieces: PagePiece[]; marks: PageMark[] }

type Box = MeasuredShape["box"];
const CJK = /[\u3400-\u9fff]/, wide = (box: Box) => box[2] - box[0], tall = (box: Box) => box[3] - box[1];
const median = (values: number[]) => values.length ? [...values].sort((a, b) => a - b)[values.length >> 1] : 0;
const say = (value: number) => String(Math.round(value * 10) / 10);
const signed = (value: number) => (value > 0 ? "+" : "") + say(value);
const channels = (color: string) => /^#[0-9a-f]{6}$/i.test(color) ? [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16)) : [128, 128, 128];
const colorGap = (a: string, b: string) => { const x = channels(a), y = channels(b); return Math.max(...x.map((value, index) => Math.abs(value - y[index]))); };
const white = (color: string) => colorGap(color, "#ffffff") < 6;
const dark = (color: string) => { const [r, g, b] = channels(color); return Math.max(r, g, b) < 110 && Math.max(r, g, b) - Math.min(r, g, b) < 30; };
const excerpt = (text: string) => { const words = text.replace(/\s+/g, " ").trim(); return `“${words.length > 14 ? words.slice(0, 13) + "…" : words}”`; };

/** The kind of face a font is, the same for the fonts one computer and another have for it. */
export function faceOf(font: string): string {
  if (/仿宋|fang\s?song/i.test(font)) return "仿宋";
  if (/楷|kai/i.test(font)) return "楷体";
  if (/圆|yuan|round/i.test(font)) return "圆体";
  if (/隶|baoli|lisu/i.test(font)) return "隶书";
  if (/黑|hei|ping\s?fang|gothic|sans/i.test(font)) return "黑体";
  if (/宋|song|sim\s?sun|ming|serif/i.test(font)) return "宋体";
  return font.replace(/[-,].*$/, "") || "未知字体";
}
const heavy = (run: MeasuredRun) => (run.bold || /bold|heavy|black|demi|粗/i.test(run.font)) && !/math|extra|symbol/i.test(run.font);
/** The same words whichever way they are typed: no spaces or punctuation, and no look-alike characters some PDFs hold. */
const keyOf = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function pieces(drawing: PageDrawing): PagePiece[] {
  const runs: MeasuredRun[] = [];
  for (const drawn of drawing.runs) {
    // The pieces brackets and roots are built from, which some fonts keep where no character is.
    const run = { ...drawn, text: drawn.text.replace(/[\ue000-\uf8ff\u0000-\u001f]/g, "") };
    if (!run.upright || !run.text.trim() || /^[\s.…·⋯]+$/.test(run.text) || run.right < 0 || run.x > drawing.width || run.y < 0 || run.y > drawing.height + run.size) continue;
    // Drawn twice in one place, such as a number in two colours or words over their own shadow: what is drawn last shows.
    const off = Math.max(.5, run.size * .12), same = runs.findIndex(other => other.text === run.text && Math.abs(other.size - run.size) < .3 && Math.abs(other.x - run.x) < off && Math.abs(other.y - run.y) < off);
    if (same >= 0) runs.splice(same, 1);
    runs.push(run);
  }
  const rows: { y: number; size: number; runs: MeasuredRun[] }[] = [];
  for (const run of [...runs].sort((a, b) => b.size - a.size || a.y - b.y)) {
    const row = rows.filter(row => Math.abs(row.y - run.y) <= Math.max(.9, Math.min(run.size, row.size) * .06)).sort((a, b) => Math.abs(a.y - run.y) - Math.abs(b.y - run.y))[0];
    if (row) row.runs.push(run); else rows.push({ y: run.y, size: run.size, runs: [run] });
  }
  // The raised, lowered and stacked parts of a formula belong to the line of words they stand in.
  const beside = (line: typeof rows[number], run: MeasuredRun, reach: number) => Math.abs(line.y - run.y) < Math.max(line.size, run.size) * reach
    && run.right > Math.min(...line.runs.map(item => item.x)) - run.size && run.x < Math.max(...line.runs.map(item => item.right)) + run.size;
  const lines = rows.filter(row => row.runs.some(run => CJK.test(run.text)));
  const standing = [...lines];
  // A line that is a formula throughout is where most of it stands.
  const formulas = rows.filter(row => !lines.includes(row)).map(row => ({ ...row, runs: row.runs.filter(run => !lines.some(line => beside(line, run, 1.1))) })).filter(row => row.runs.length)
    .sort((a, b) => b.runs.reduce((sum, run) => sum + run.text.trim().length * run.size, 0) - a.runs.reduce((sum, run) => sum + run.text.trim().length * run.size, 0));
  for (const row of formulas) {
    const own = row.runs.filter(run => !standing.some(line => !lines.includes(line) && beside(line, run, .95)));
    if (own.length) standing.push({ ...row, runs: own });
  }
  const found: PagePiece[] = [];
  for (const row of standing) {
    let piece: PagePiece | undefined;
    row.runs.sort((a, b) => a.x - b.x);
    const base = median(row.runs.filter(run => CJK.test(run.text)).map(run => run.y)) || median(row.runs.map(run => run.y));
    row.runs.forEach((run, index) => {
      const words = CJK.test(run.text), face = faceOf(run.font), bold = heavy(run);
      const joins = piece && run.x - piece.right < Math.max(run.size, piece.size) * 1.5 && colorGap(run.color, piece.color) < 12 && Math.abs(run.size - piece.size) < .6
        && (!words || !piece.face || piece.face === face && piece.bold === bold);
      if (piece && joins) {
        piece.text += (run.x - piece.right > run.size * .4 ? " " : "") + run.text; piece.right = Math.max(piece.right, run.right);
        if (words && !piece.face) { piece.face = face; piece.bold = bold; }
        if (!words && !piece.latin) piece.latin = face;
      } else found.push(piece = { text: run.text, key: "", x: run.x, right: run.right, y: base, size: run.size, face: words ? face : "", latin: words ? "" : face, bold, color: run.color, first: !index });
    });
  }
  for (const piece of found) { piece.text = piece.text.normalize("NFKC").trim(); piece.key = keyOf(piece.text); }
  return found.filter(piece => piece.text).sort((a, b) => a.y - b.y || a.x - b.x);
}

const lookKey = (mark: MeasuredShape) => `${mark.fill?.color ?? ""}/${mark.stroke?.color ?? ""}/${mark.picture ? 1 : 0}`;
const touches = (a: Box, b: Box, by: number) => a[0] - by < b[2] && b[0] - by < a[2] && a[1] - by < b[3] && b[1] - by < a[3];
const around = (boxes: Box[]): Box => [Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1])), Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))];

/** The strokes of roots, fractions and brackets drawn among the words of a line, in the words' own colour. */
const inFormula = (shape: MeasuredShape, words: MeasuredRun[]) => {
  const color = (shape.fill ?? shape.stroke)?.color;
  return !!color && !shape.picture && !shape.fill?.gradient && !shape.fill?.pattern && tall(shape.box) < 34 && wide(shape.box) < 160 && (!shape.fill || tall(shape.box) < 1.2 || wide(shape.box) < 6)
    && words.some(run => colorGap(run.color, color) < 12 && touches([run.x, run.y - run.size * 1.2, run.right, run.y + run.size * .5], shape.box, run.size * .8));
};
function marks(drawing: PageDrawing): PageMark[] {
  const kept: PageMark[] = [];
  for (const shape of drawing.shapes) {
    const fill = shape.fill && (shape.fill.gradient || shape.fill.pattern || !white(shape.fill.color)) ? shape.fill : undefined, stroke = shape.stroke && !white(shape.stroke.color) ? shape.stroke : undefined;
    if (!fill && !stroke && !shape.picture) continue;
    const color = (fill ?? stroke)?.color;
    // The bars of fractions and roots, and underlines no longer than a blank's.
    if (color && dark(color) && tall(shape.box) < 1.2 && wide(shape.box) < 60 || inFormula(shape, drawing.runs)) continue;
    const mark: PageMark = { box: shape.box, ...(fill ? { fill } : {}), ...(stroke ? { stroke, lineWidth: shape.lineWidth } : {}), ...(shape.picture ? { picture: true } : {}) };
    // A box filled and then outlined, or drawn over again.
    const same = kept.find(other => other.box.every((value, index) => Math.abs(value - mark.box[index]) < 1) && !!other.picture === !!mark.picture
      && (!other.fill || !mark.fill || other.fill.color === mark.fill.color) && (!other.stroke || !mark.stroke || other.stroke.color === mark.stroke.color));
    if (same) { same.fill ??= mark.fill; if (!same.stroke && mark.stroke) { same.stroke = mark.stroke; same.lineWidth = mark.lineWidth; } }
    else kept.push(mark);
  }
  // Ruled lines and other shapes repeated at even steps, as one.
  const groups = new Map<string, PageMark[]>();
  for (const mark of kept) { const key = `${lookKey(mark)}/${Math.round(wide(mark.box))}/${Math.round(tall(mark.box))}`; groups.set(key, [...groups.get(key) ?? [], mark]); }
  const repeated: PageMark[] = [], single: PageMark[] = [];
  for (const group of groups.values()) {
    const steps = (axis: 0 | 1) => { const at = group.map(mark => mark.box[axis]).sort((a, b) => a - b); return at.slice(1).map((value, index) => value - at[index]); };
    const even = group.length >= 4 && ([1, 0] as const).find(axis => { const gaps = steps(axis), step = median(gaps); return step > .5 && gaps.every(gap => Math.abs(gap - step) < Math.max(.6, step * .05)) && Math.max(...group.map(m => m.box[1 - axis])) - Math.min(...group.map(m => m.box[1 - axis])) < 1; });
    if (even === false || even === undefined) single.push(...group);
    else { const step = median(steps(even)); repeated.push({ ...group[0], box: around(group.map(mark => mark.box)), times: group.length, step: even ? [0, step] : [step, 0] }); }
  }
  // The strokes of a drawing or an ornament, as one: small shapes that touch.
  const small = single.filter(mark => !mark.picture && wide(mark.box) < 200 && tall(mark.box) < 200 && (wide(mark.box) < 60 || tall(mark.box) < 60)), rest = single.filter(mark => !small.includes(mark));
  const clusters: PageMark[][] = [];
  for (const mark of small) {
    const near = clusters.filter(cluster => cluster.some(other => touches(other.box, mark.box, 1)));
    near.forEach(cluster => clusters.splice(clusters.indexOf(cluster), 1));
    clusters.push([mark, ...near.flat()]);
  }
  for (const cluster of clusters) {
    if (cluster.length < 6) rest.push(...cluster);
    else { const main = [...cluster].sort((a, b) => wide(b.box) * tall(b.box) - wide(a.box) * tall(a.box))[0]; rest.push({ ...main, box: around(cluster.map(mark => mark.box)), strokes: cluster.length }); }
  }
  return [...repeated, ...rest].filter(mark => wide(mark.box) > 3 || tall(mark.box) > 3).sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}

export function measurePage(drawing: PageDrawing): PageMeasure {
  return { width: drawing.width, height: drawing.height, pieces: pieces(drawing), marks: marks(drawing) };
}

const faceName = (piece: PagePiece) => `${piece.face || piece.latin}${piece.bold ? "粗" : ""}`;
const setAlike = (a: PagePiece, b: PagePiece) => Math.abs(a.size - b.size) < .3 && colorGap(a.color, b.color) < 12 && (!a.face || !b.face || a.face === b.face && a.bold === b.bold);
const lookName = (look: MeasuredLook) => look.pattern ? "图案" : look.gradient ? `渐变 ${look.gradient[0]}→${look.gradient.at(-1)}` : look.color;
function markName(mark: PageMark): string {
  const [left, top] = mark.box, one = mark.times ? [wide(mark.box) - (mark.times - 1) * mark.step![0], tall(mark.box) - (mark.times - 1) * mark.step![1]] : [wide(mark.box), tall(mark.box)];
  const kind = mark.picture ? "图片" : mark.strokes ? `小图形（${mark.strokes} 笔）` : one[1] < 1.6 ? "横线" : one[0] < 1.6 ? "竖线" : mark.fill ? "色块" : "线框";
  const colors = mark.picture ? "" : [mark.fill && lookName(mark.fill), mark.stroke && `${mark.fill ? "边" : ""}${lookName(mark.stroke)}${mark.lineWidth ? ` 粗 ${say(mark.lineWidth)}` : ""}`].filter(Boolean).join(" ");
  return `${kind} 左 ${say(left)} 上 ${say(top)} 宽 ${say(one[0])} 高 ${say(one[1])}${colors ? " " + colors : ""}${mark.times ? ` ×${mark.times}，每隔 ${say(mark.step![0] || mark.step![1])}` : ""}`;
}

/** Each way the words of a page are set: how many places, how far apart its lines are, and where they begin. */
function styles(measure: PageMeasure): string[] {
  const groups: PagePiece[][] = [];
  for (const piece of measure.pieces) { const group = groups.find(group => setAlike(group[0], piece)); if (group) group.push(piece); else groups.push([piece]); }
  return groups.map(group => {
    const starts = group.filter(piece => piece.first), gaps = starts.slice(1).map((piece, index) => piece.y - starts[index].y).filter(gap => gap > 1 && gap < group[0].size * 2.6);
    const lefts = new Map<number, number>(); for (const piece of group) { const at = Math.round(piece.x * 2) / 2; lefts.set(at, (lefts.get(at) ?? 0) + 1); }
    const left = [...lefts].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([at]) => say(at)).join("、"), example = [...group].sort((a, b) => Math.min(b.text.length, 10) - Math.min(a.text.length, 10))[0];
    const faced = group.find(piece => piece.face) ?? group[0], latin = group.find(piece => piece.latin && piece.face)?.latin;
    return `${say(median(group.map(piece => piece.size)))} 磅 ${faceName(faced)}${latin && faced.face ? `＋${latin}` : ""} ${group[0].color}，${group.length} 处${gaps.length > 1 ? `，行距 ${say(median(gaps))}` : ""}，左 ${left}，如 ${excerpt(example.text)}`;
  });
}

/** Points a place may be off before it is told: closer than this it does not show, and is not worth another try. */
const NEAR = 1.2;
const MOST_LINES = 45, MOST_MARKS = 30, MOST_DIFFERENCES = 40;
/** A page's sizes for someone about to set a paper like it: its lines one by one, then its shapes. */
export function describePage(measure: PageMeasure): { size: string; styles: string[]; lines: string[]; shapes: string[] } {
  const rows: string[] = []; let above: PagePiece | undefined, last: PagePiece | undefined;
  for (const piece of measure.pieces.filter(piece => piece.key)) {
    if (last && Math.abs(piece.y - last.y) < 1.5) rows[rows.length - 1] += ` ｜ 左 ${say(piece.x)} ${setAlike(piece, last) ? "" : `${say(piece.size)} ${faceName(piece)} ${piece.color} `}${excerpt(piece.text)}`;
    else { above = last; rows.push(`基线 ${say(piece.y)}${above ? `（${signed(piece.y - above.y)}）` : ""} 左 ${say(piece.x)} 右 ${say(piece.right)} ${say(piece.size)} ${faceName(piece)} ${piece.color} ${excerpt(piece.text)}`); }
    last = piece;
  }
  return { size: `${say(measure.width)}×${say(measure.height)}`, styles: styles(measure), lines: rows.length > MOST_LINES ? [...rows.slice(0, MOST_LINES), `……还有 ${rows.length - MOST_LINES} 行`] : rows,
    shapes: measure.marks.length > MOST_MARKS ? [...measure.marks.slice(0, MOST_MARKS).map(markName), `……还有 ${measure.marks.length - MOST_MARKS} 处`] : measure.marks.map(markName) };
}

/** The same words on both pages, in reading order; lines broken elsewhere are paired by how they begin. */
function pair(reference: PagePiece[], own: PagePiece[]): [PagePiece, PagePiece][] {
  const left = new Set(own), pairs: [PagePiece, PagePiece][] = [];
  const take = (matches: (a: PagePiece, b: PagePiece) => boolean) => {
    for (const piece of reference) {
      if (!piece.key || pairs.some(([a]) => a === piece)) continue;
      const expected = pairs.length ? median(pairs.map(([a, b]) => b.y - a.y)) : 0;
      const found = [...left].filter(other => other.key && matches(piece, other)).sort((a, b) => Math.hypot(a.y - piece.y - expected, a.x - piece.x) - Math.hypot(b.y - piece.y - expected, b.x - piece.x))[0];
      if (found) { left.delete(found); pairs.push([piece, found]); }
    }
  };
  take((a, b) => a.key.length > 3 && a.key === b.key);
  take((a, b) => a.key === b.key && Math.abs(a.y - b.y) < 60);
  take((a, b) => a.key.length > 5 && b.key.length > 5 && a.key.slice(0, 6) === b.key.slice(0, 6));
  return pairs.sort(([a], [b]) => a.y - b.y || a.x - b.x);
}

export interface PageComparison { sameText: string; differences: string[]; note?: string; reference?: string[]; page?: string[] }
/**
 * How a page of a paper differs from the reference beside it, in points. A line's place is told by how far it is from
 * the line above it, so one gap that is off counts once instead of moving everything after it.
 */
export function comparePages(reference: PageMeasure, own: PageMeasure): PageComparison {
  const pairs = pair(reference.pieces, own.pieces), worded = reference.pieces.filter(piece => piece.key).length;
  const alike = pairs.length >= 3 && pairs.length >= Math.min(worded, own.pieces.filter(piece => piece.key).length) * .35;
  const found = new Map<string, { say: (places: string, times: number) => string; places: string[]; weight: number }>();
  const add = (key: string, place: string, weight: number, words: (places: string, times: number) => string) => {
    const same = found.get(key); if (same) same.places.push(place); else found.set(key, { say: words, places: [place], weight });
  };
  const lines: string[] = [];
  if (Math.abs(reference.width - own.width) > 1.5 || Math.abs(reference.height - own.height) > 1.5) lines.push(`纸张 ${say(own.width)}×${say(own.height)}，参考 ${say(reference.width)}×${say(reference.height)}`);
  const step = (value: number) => Math.round(value * 2) / 2;
  for (const [a, b] of pairs) {
    const place = excerpt(a.text);
    if (Math.abs(a.size - b.size) > .3) add(`size ${step(a.size)} ${step(b.size)}`, place, 5, places => `字号 ${say(b.size)}，参考 ${say(a.size)}：${places}`);
    if (colorGap(a.color, b.color) > 12) add(`color ${a.color} ${b.color}`, place, 5, places => `文字颜色 ${b.color}，参考 ${a.color}：${places}`);
    if (a.face && b.face && (a.face !== b.face || a.bold !== b.bold)) add(`face ${faceName(a)} ${faceName(b)}`, place, 4, places => `字体 ${faceName(b)}，参考 ${faceName(a)}：${places}`);
    if (Math.abs(b.x - a.x) > NEAR) add(`left ${step(b.x - a.x)}`, place, 3, places => `左边比参考${b.x > a.x ? "靠右" : "靠左"} ${say(Math.abs(b.x - a.x))}：${places}`);
    if (!a.first && !b.first) continue;
    const above = pairs.filter(([c, d]) => a.y - c.y > 2 && b.y - d.y > 0 && c.x < a.right && a.x < c.right).at(-1) ?? pairs.filter(([c, d]) => a.y - c.y > 2 && b.y - d.y > 0).at(-1);
    const foot = a.y > reference.height * .92 && b.y > own.height * .92;
    const gap = foot ? (b.y - own.height) - (a.y - reference.height) : above ? (b.y - above[1].y) - (a.y - above[0].y) : b.y - a.y;
    if (Math.abs(gap) <= NEAR) continue;
    if (foot || !above) add(`edge ${step(gap)} ${place}`, place, 4, places => `${foot ? "距页底" : "距页顶"} ${say(foot ? own.height - b.y : b.y)}，参考 ${say(foot ? reference.height - a.y : a.y)}：${places}`);
    else add(`gap ${step(gap)} ${setAlike(above[0], a)}`, `${excerpt(above[0].text)}→${place}`, 3, places => `与上一行的距离比参考${gap > 0 ? "大" : "小"} ${say(Math.abs(gap))}：${places}`);
  }
  for (const { say: words, places } of [...found.values()].sort((a, b) => b.weight - a.weight || b.places.length - a.places.length))
    lines.push(words(places.slice(0, 4).join("、") + (places.length > 4 ? `等 ${places.length} 处` : ""), places.length));

  // Words only the reference has are the reference's own once the papers read differently.
  const unpaired = alike ? reference.pieces.filter(piece => piece.key.length > 1 && !pairs.some(([a]) => a === piece)) : [];
  if (unpaired.length) lines.push(`参考里这几处文字在这一页没对上：${unpaired.slice(0, 6).map(piece => excerpt(piece.text)).join("、")}${unpaired.length > 6 ? `等 ${unpaired.length} 处` : ""}`);

  // Shapes at the page's edges and the length of it are held against the page; those among the words, against the words by them.
  const fixed = (mark: PageMark, page: PageMeasure) => mark.box[0] < 1.5 || mark.box[1] < page.height * .07 || mark.box[2] > page.width - 1.5 || mark.box[3] > page.height * .94 || tall(mark.box) > page.height * .6;
  const anchor = (mark: PageMark) => [...pairs].sort(([a], [b]) => Math.abs(a.y - mark.box[3]) - Math.abs(b.y - mark.box[3]))[0];
  const free = new Set(own.marks), missing: string[] = [], shapes: string[] = [];
  for (const mark of reference.marks) {
    const steady = fixed(mark, reference), by = steady ? undefined : anchor(mark), down = by ? by[1].y - by[0].y : 0;
    const paint = mark.fill ?? mark.stroke;
    const match = [...free].filter(other => !!other.picture === !!mark.picture && fixed(other, own) === steady && !!other.times === !!mark.times).map(other => {
      const color = paint && (other.fill ?? other.stroke) ? colorGap(paint.color, (other.fill ?? other.stroke)!.color) : 0;
      const dx = other.box[0] - mark.box[0], dy = steady || by ? other.box[1] - mark.box[1] - down : 0, dw = wide(other.box) - wide(mark.box), dh = tall(other.box) - tall(mark.box);
      return { other, color, dx, dy, dw, dh, cost: Math.abs(dx) + Math.abs(dy) + Math.abs(dw) * .5 + Math.abs(dh) * .5 + color * .3 + (!!mark.fill === !!other.fill ? 0 : 20) };
    }).sort((a, b) => a.cost - b.cost)[0];
    if (!match || match.cost > 40 + Math.max(wide(mark.box), tall(mark.box)) * .25) { missing.push(markName(mark)); continue; }
    free.delete(match.other);
    const { other, dx, dy, dw, dh } = match, says: string[] = [];
    if (Math.abs(dx) > NEAR) says.push(`左 ${signed(dx)}`);
    if ((steady || by && alike) && Math.abs(dy) > NEAR * 1.25) says.push(`${steady ? "上" : `相对 ${excerpt(by![0].text)} 上下`} ${signed(dy)}`);
    if (Math.abs(dw) > NEAR) says.push(`宽 ${signed(dw)}`);
    if (Math.abs(dh) > NEAR) says.push(`高 ${signed(dh)}`);
    for (const part of ["fill", "stroke"] as const) {
      const a = mark[part], b = other[part];
      if (a && b ? colorGap(a.color, b.color) > 12 || !!a.gradient !== !!b.gradient || !!a.pattern !== !!b.pattern || a.gradient && b.gradient && colorGap(a.gradient.at(-1)!, b.gradient.at(-1)!) > 12 : !!a !== !!b)
        says.push(`${part === "fill" ? "底色" : "线条"} ${b ? lookName(b) : "无"}，参考 ${a ? lookName(a) : "无"}`);
    }
    if (mark.stroke && other.stroke && Math.abs((mark.lineWidth ?? 0) - (other.lineWidth ?? 0)) > .3) says.push(`线粗 ${say(other.lineWidth ?? 0)}，参考 ${say(mark.lineWidth ?? 0)}`);
    if (mark.times && other.times && Math.abs((mark.step![0] || mark.step![1]) - (other.step![0] || other.step![1])) > .4) says.push(`间隔 ${say(other.step![0] || other.step![1])}，参考 ${say(mark.step![0] || mark.step![1])}`);
    if (says.length) shapes.push(`${markName(mark)}：${says.join("，")}`);
  }
  lines.push(...shapes, ...missing.slice(0, 12).map(name => `参考有、这里没有：${name}`), ...(missing.length > 12 ? [`参考还有 ${missing.length - 12} 处图形这里没有`] : []));
  const extra = [...free].filter(mark => !mark.strokes);
  lines.push(...extra.slice(0, 8).map(mark => `这里多出：${markName(mark)}`), ...(extra.length > 8 ? [`这里还多出 ${extra.length - 8} 处图形`] : []));
  const differences = lines.length > MOST_DIFFERENCES ? [...lines.slice(0, MOST_DIFFERENCES), `……还有 ${lines.length - MOST_DIFFERENCES} 项`] : lines;
  return { sameText: `${pairs.length}/${worded}`, differences,
    ...(alike ? {} : { note: "两页文字不同，不能逐行对照位置：按 reference 和 page 中同一种用途的文字（正文、标题、题号、页眉等）对照字号、字体、颜色、行距和左边距", reference: styles(reference), page: styles(own) }) };
}
