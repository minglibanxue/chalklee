import type { Expression } from "./formula";

const matrix = (lines: string[][]) => "\\begin{matrix}" + lines.map(row => row.join("&")).join("\\\\") + "\\end{matrix}";

// A return in a molecular label moves the bond to the first character
// of the last run. The runs are still printed side by side.
function joined(parts: Expression[]): Expression {
  const value = parts.map((part, i) => i + 1 === parts.length ? `<mrow data-ee-link="">${part.ml}</mrow>` : part.ml);
  return { latex: parts.map(p => p.latex).join(""), ml: value.join("") };
}

function label(key: number, value: Expression) {
  return `<mpadded data-ee-site="${key}"><mrow>${value.ml}</mrow><mspace width="0"/></mpadded>`;
}

function formula(kind: string, flags: number, ml: string, latex: string) {
  return { latex, ml: `<mrow data-ee-chem="${kind}" data-ee-flags="${flags}">${ml}<mspace width="0"/></mrow>` };
}

function molecule(flags: number, records: number[], labels: Expression[], version: number) {
  const h = flags >> 8 & 15, w = flags >> 4 & 15, baseline = flags & 15;
  if (!w || !h || baseline >= h) throw new RangeError();
  const rows = Array.from({ length: h }, () => Array<string>(w).fill(""));
  const occupied = new Set<number>();
  let next = 0, ml = "";
  for (const record of records) {
    const site = record >> 8, x = site & 15, y = site >> 4;
    if (x >= w || y >= h || occupied.has(site)) throw new RangeError();
    occupied.add(site);
    if (!(x & 1) && !(y & 1)) {
      if (next >= labels.length) throw new RangeError();
      const item = labels[next++];
      rows[y][x] = item.latex;
      ml += label(site, item);
    } else {
      const diagonal = !!(x & 1) && !!(y & 1);
      let code = record & 255;
      if (!diagonal && code > 3 && version < 0x02000938) code = 1;
      if (code < 1 || code > 6) throw new RangeError();
      const order = code <= 3 ? code : 7 - code;
      rows[y][x] = diagonal ? (code <= 3 ? "\\diagdown" : "\\diagup").repeat(order) :
        (x & 1 ? ["", "{-}", "{=}", "{\\equiv}"] : ["", "\\vert", "\\Vert", "\\vert\\vert\\vert"])[order];
      ml += `<mspace data-ee-bond="${site * 256 + code}"/>`;
    }
  }
  if (next !== labels.length) throw new RangeError();
  return formula("molecule", flags, ml, matrix(rows));
}

// Ring vertices are stored clockwise, but occupied labels are serialized
// in reading order. Low six bits select bonds, the next six select text.
function ring(flags: number, records: number[], labels: Expression[]) {
  const code = records[0] & 0xfff;
  if (records.length !== 1 || code < 0x71 || code > 0x79) throw new RangeError();
  const upright = code < 0x75, mask = flags >> 6 & 63;
  const slots = upright ? [0, 5, 1, 4, 2, 3] : [1, 2, 0, 3, 5, 4];
  const occupied = slots.filter(i => mask & (1 << i));
  if (occupied.length !== labels.length) throw new RangeError();
  const symbol = code === 0x75 ? "○" : code === 0x71 || code === 0x76 ? "⬡" : code === 0x74 || code === 0x79 ? "⏣" : "⌬";
  const ml = `<mspace data-ee-ring="${records[0]}"/>` + occupied.map((site, i) => label(site, labels[i])).join("");
  const positions = upright ? [[-1,0,-1], [5,-1,1], [-1,-2,-1], [4,-1,2], [-1,3,-1]]
    : [[1,2], [-2,3], [5,4]];
  const entry = (i: number) => labels[occupied.indexOf(i)]?.latex ?? "";
  const bond = (i: number, mark: string) => flags & (1 << i) ? mark : "";
  const shape = `{\\Huge\\text{${symbol}}}`;
  const latex = positions.map((row,y) => row.map(i => {
    if (i === -2) return upright ? shape : entry(0) + bond(0, "{-}") + shape;
    if (i < 0) return "";
    const side = upright ? i % 3 !== 0 : i % 3 === 0;
    const line = bond(i, side ? "{-}" : "\\vert ");
    if (!side) return y === 0 ? entry(i) + line : line + entry(i);
    return i >= 4 ? entry(i) + line : line + entry(i);
  }));
  const columns = positions[0].map((_, x) => latex.some(row => !!row[x]));
  const rows = latex.filter(row => row.some(Boolean)).map(row => row.filter((_, i) => columns[i]));
  return formula("ring", flags, ml, rows.length === 1 ? rows[0].join("") : matrix(rows));
}

function shells(rows: Expression[][]) {
  if (rows.length !== 1 || !rows[0].length) throw new RangeError();
  const [center, ...layers] = rows[0];
  const latex = `\\left(${center.latex}\\right)` + layers.map(v => `\\,${v.latex}\\,\\big)`).join("");
  return formula("shells", 0, rows[0].map((cell, i) => label(i, cell)).join(""), latex);
}

function transfer(flags: number, cells: Expression[]) {
  const n = cells.length === 3 ? 2 : cells.length - 2;
  if (n < 2 || n > 4) throw new RangeError();
  const upper = flags >> 4 & 15, lower = flags >> 8 & 15;
  if (n + Number(!!upper) + Number(!!lower) !== cells.length) throw new RangeError();
  const chain = cells.slice(0, n);
  let latex = chain.map(cell => cell.latex).join("");
  let ml = chain.map((cell, i) => label(i, cell)).join("");
  const marker = (pair: number, caption: Expression, top: boolean) => {
    const from = pair >> 2, to = pair & 3;
    if (from >= n || to >= n || from === to) throw new RangeError();
    const command = flags & 4 ? "\\overline" : from > to ? "\\xleftarrow" : "\\xrightarrow";
    latex = (top ? "\\overset" : "\\underset") + `{${command}{${caption.latex}}}{${latex}}`;
    ml += label(top ? 4 : 5, caption);
  };
  if (upper) marker(upper, cells[n], true);
  if (lower) marker(lower, cells[n + Number(!!upper)], false);
  return formula("transfer", flags, ml, latex);
}

// Mapping boxes use the same inline container as molecular structures.
// Each descriptor adds a column and may insert a caption slot before it.
// Each connector links the same numbered rows in adjacent columns.
function mapping(flags: number, records: number[], slots: Expression[][]): Expression {
  if (records.length < 1 || records.length > 2) throw new RangeError();
  const columns = [slots[0]];
  let at = 1;
  for (const record of records) {
    if (record & 1) {
      if (!slots[at]) throw new RangeError();
      columns.push(slots[at++]);
    } else columns.push([]);
    if (!slots[at]) throw new RangeError();
    columns.push(slots[at++]);
  }
  if (at !== slots.length) throw new RangeError();
  const arrows = ["", "rightarrow", "leftarrow", "leftrightarrow"];
  const rows = Array.from({ length: Math.max(...columns.map(c => c.length)) }, (_, row) =>
    columns.map((column, index) => {
      const text = column[row]?.latex ?? "";
      if (!(index & 1)) return text;
      const kind = records[index >> 1] >> 12;
      if (!kind || !columns[index-1][row] || !columns[index+1][row]) return text;
      const direction = (kind-1) & 3;
      const name = arrows[direction];
      const dashed = kind > 4 && (direction === 1 || direction === 2);
      if (name && !dashed) return text ? "\\x" + name + "{" + text + "}" : "\\long" + name;
      const arrow = dashed ? "\\dash" + name : "\\rule{1.5em}{0.05em}";
      return text ? "\\overset{" + text + "}{" + arrow + "}" : arrow;
    }));
  const ml = records.map(value => '<mspace data-ee-mapping="' + value + '"/>').join("") +
    columns.map((column, i) => column.map((value, row) => label(i * 256 + row, value)).join("")).join("");
  return formula("mapping", flags, ml, matrix(rows));
}

export function chemistry(flags: number, records: number[], rows: Expression[][], version: number): Expression {
  const kind = flags >> 12;
  if (kind === 0) return molecule(flags, records, rows.map(joined), version);
  if (kind === 2) return ring(flags, records, rows.map(joined));
  if (!records.length && kind === 3) return transfer(flags, rows.map(joined));
  if (!records.length && kind === 4) return shells(rows);
  if (kind === 6) return mapping(flags, records, rows);
  throw new RangeError();
}
