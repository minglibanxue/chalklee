import { chemistry } from "./chemistry";
import { findColor, type Rgb } from "./color";
import { TikzError } from "./error";
import { GLYPHS, type Glyph, type GlyphFont } from "./glyphs";
import { evaluate } from "./math";
import { readCommand, readGroup, skipSpace, splitTop } from "./read";
import { CHAR_CLASS, FUNCTION_NAMES, SYMBOLS, type AtomClass } from "./symbols";

/** What a label draws, from the left end of its baseline, with y pointing up. */
export type Ink = { x: number; y: number; color: Rgb } & (
  | { type: "glyph"; path: string; size: number; stretch: number }
  /** Chinese text comes from the reader's fonts, so every character is placed on its own. */
  | { type: "han"; char: string; size: number; family: HanFamily; bold: boolean }
  | { type: "rule"; width: number; height: number }
  | { type: "line"; points: readonly (readonly [number, number])[]; width: number; curved?: boolean }
);
export interface Box { width: number; height: number; depth: number; inks: Ink[] }

export type HanFamily = "song" | "hei" | "kai" | "fang";
export interface Font { size: number; bold: boolean; italic: boolean; han: HanFamily; color: Rgb }
export interface LabelContext {
  /** Size of the surrounding text, which \small and the like are relative to. */
  base: number;
  colors: ReadonlyMap<string, Rgb>;
  align: "left" | "center" | "right";
  /** Lines break to fit this width. */
  width?: number;
}

/** Sizes relative to the text around a figure, as Chinese documents set them: 小五 for \small, 五号 for \normalsize. */
const SIZES: Record<string, number> = {
  tiny: 5.5 / 10.5, scriptsize: 6.5 / 10.5, footnotesize: 7.5 / 10.5, small: 9 / 10.5, normalsize: 1, large: 12 / 10.5, Large: 15 / 10.5, LARGE: 18 / 10.5, huge: 22 / 10.5, Huge: 26 / 10.5
};
/** Distance between the columns of a table in em. */
const TABLE_GAP = 1.15;
/** Distance between lines in em. */
const LINE = 1.56;
const HAN: Record<string, HanFamily> = { songti: "song", heiti: "hei", kaishu: "kai", fangsong: "fang" };
const SPACES: Record<string, number> = { quad: 1, qquad: 2, enspace: 0.5, ",": 1 / 6, thinspace: 1 / 6, ":": 2 / 9, ">": 2 / 9, ";": 5 / 18, "!": -1 / 6, " ": 1 / 3 };
const LITERAL = new Set(["%", "&", "#", "_", "$", "{", "}"]);
/** Commands that change nothing a label shows. */
const NEUTRAL = new Set(["centering", "noindent", "normalfont", "rmfamily", "ttfamily", "mdseries", "upshape", "selectfont", "relax", "protect", "leavevmode", "nolimits", "limits"]);

const empty = (width = 0): Box => ({ width, height: 0, depth: 0, inks: [] });
const moved = (box: Box, dx: number, dy: number): Ink[] => dx || dy ? box.inks.map(ink => ({ ...ink, x: ink.x + dx, y: ink.y + dy })) : box.inks;

function row(boxes: readonly Box[]): Box {
  const out = empty();
  for (const box of boxes) {
    out.inks.push(...moved(box, out.width, 0));
    out.width += box.width;
    out.height = Math.max(out.height, box.height);
    out.depth = Math.max(out.depth, box.depth);
  }
  return out;
}

/** Characters as wide as they are tall, which the reader's Chinese fonts draw. */
const isHan = (char: string) => /[‘’“”—…℃①-⓿⺀-鿿豈-﫿︰-﹏！-｠￠-￦]|[\u{20000}-\u{2ffff}]/u.test(char);
const HAN_OPEN = /[（《「『【〔“‘]/, HAN_CLOSE = /[，。、；：？！）》」』】〕”’]/;

/** How a character sits next to others: Chinese keeps a small distance from letters and digits, but not from signs. */
function edges(char: string): Pick<Piece, "tightBefore" | "tightAfter" | "noStart" | "half"> {
  if (HAN_OPEN.test(char)) return { tightBefore: true, tightAfter: true, half: "left" };
  if (HAN_CLOSE.test(char)) return { tightBefore: true, tightAfter: true, noStart: true, half: "right" };
  if (/[—…]/.test(char)) return { tightBefore: true, tightAfter: true };
  if (/[-/'`–]/.test(char)) return { tightBefore: true, tightAfter: true };
  if (/[([{]/.test(char)) return { tightAfter: true };
  return /[)\]},.;:!?%％℃]/.test(char) ? { tightBefore: true, noStart: true } : {};
}

function glyphBox(font: GlyphFont, char: string, size: number, color: Rgb, glyph: Glyph | undefined = GLYPHS[font][char]): Box & { italic: number } {
  if (!glyph) throw new TikzError(`标注里的“${char}”还画不了。`);
  const [width, height, depth, italic, path] = glyph;
  return { width: width * size, height: height * size, depth: depth * size, italic: italic * size, inks: [{ type: "glyph", path, size, stretch: 1, x: 0, y: 0, color }] };
}

function hanBox(char: string, font: Font): Box {
  return {
    width: font.size, height: 0.777 * font.size, depth: 0.173 * font.size,
    inks: [{ type: "han", char, size: font.size, family: font.bold && font.han === "song" ? "hei" : font.han, bold: font.bold, x: 0, y: 0, color: font.color }]
  };
}

/** Raised and lowered characters, which are set as such. */
const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ", LOWERED = "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₙ", PLAIN = "0123456789+-=()n";
/** The raised or lowered characters at `at` as a formula writes them. */
function script(text: string, at: number): { source: string; end: number } | undefined {
  const all = RAISED.includes(text[at]) ? RAISED : LOWERED.includes(text[at]) ? LOWERED : undefined;
  if (!all) return undefined;
  let end = at, body = "";
  for (; end < text.length && all.includes(text[end]); end++) body += PLAIN[all.indexOf(text[end])];
  return { source: `${all === RAISED ? "^" : "_"}{${body}}`, end };
}

/** A formula with raised and lowered characters written as ^ and _. */
function plainScripts(formula: string): string {
  let out = "";
  for (let at = 0; at < formula.length;) {
    const next = script(formula, at);
    out += next?.source ?? formula[at];
    at = next?.end ?? at + 1;
  }
  return out;
}

/** Signs that Chinese fonts draw as wide as a character, for those that have no outline here. */
const isWide = (char: string) => /[‰※℀-⅏⅐-↏∀-⋿⌀-⏿─-◿☀-➿⬀-⯿♀♂]/u.test(char);

const ALIASES: Record<string, string> = { "·": "⋅", "Ω": "Ω", "µ": "μ", "∆": "Δ", "‐": "-", "‑": "-", "⊿": "△", "∟": "∠", "•": "∙", "º": "°", "⟂": "⊥", "％": "%", "−": "−", "﹣": "-", "∕": "/", "⁄": "/", "‖": "∥", "▱": "▱" };

/** A character outside a formula. */
function charBox(raw: string, font: Font): Box {
  if (isHan(raw)) return hanBox(raw, font);
  const char = Object.hasOwn(ALIASES, raw) ? ALIASES[raw] : raw;
  const order: GlyphFont[] = [...(font.bold ? ["Main-Bold" as const] : font.italic ? ["Main-Italic" as const] : []), "Main-Regular", "Math-Italic", "AMS-Regular"];
  const found = order.find(name => Object.hasOwn(GLYPHS[name], char));
  if (!found && isWide(raw)) return hanBox(raw, font);
  if (!found) throw new TikzError(`标注里的“${raw}”还画不了。`);
  return glyphBox(found, char, font.size, font.color);
}

const circled = (inner: Box, font: Font): Box => {
  const ring = glyphBox("Main-Regular", "◯", font.size, font.color);
  return { ...ring, inks: [...ring.inks, ...moved(inner, (ring.width - inner.width) / 2, 0.25 * font.size - (inner.height - inner.depth) / 2)] };
};

type Argument = (what: string) => string;
/** Reads the arguments of a command, which TeX allows without braces. */
function argumentsAt(text: string, start: number): { read: Argument; optional(): string | undefined; end(): number } {
  let at = start;
  return {
    read(what) {
      const group = readGroup(text, at, "{");
      if (group) { at = group.end; return group.body; }
      at = skipSpace(text, at);
      const command = readCommand(text, at);
      const token = command ? text.slice(at, command.end) : [...text.slice(at, at + 2)][0];
      if (!token) throw new TikzError(`\\${what} 后面缺少内容。`);
      at += token.length;
      return token;
    },
    optional() {
      const group = readGroup(text, at, "[");
      if (group) at = group.end;
      return group?.body;
    },
    end: () => at
  };
}

/** Applies a command that changes the font of what follows. */
export function fontSwitch(name: string, font: Font, base: number): Font | undefined {
  if (Object.hasOwn(SIZES, name)) return { ...font, size: SIZES[name] * base };
  if (Object.hasOwn(HAN, name)) return { ...font, han: HAN[name] };
  // Letters have one shape here, but Chinese without serifs is told apart.
  if (name === "sffamily") return { ...font, han: "hei" };
  if (name === "bfseries" || name === "bf") return { ...font, bold: true };
  if (name === "itshape" || name === "it" || name === "em") return { ...font, italic: true };
  if (name === "rm" || name === "normalfont") return { ...font, bold: false, italic: false };
  if (name === "mdseries") return { ...font, bold: false };
  if (name === "upshape") return { ...font, italic: false };
  return undefined;
}

/** The font after the switches in a `font=` option such as `\small\bfseries`. */
export function readFont(text: string, font: Font, base: number): Font {
  let at = 0, result = font;
  for (;;) {
    at = skipSpace(text, at);
    if (at >= text.length) return result;
    const command = readCommand(text, at);
    if (!command) throw new TikzError(`看不懂字体设置“${text.trim()}”。`);
    at = command.end;
    if (command.name === "fontsize") {
      const args = argumentsAt(text, at), size = evaluate(args.read("fontsize"), font.size);
      args.read("fontsize");
      at = args.end();
      result = { ...result, size: size.value };
    } else if (command.name === "selectfont" || command.name === "rmfamily" || command.name === "ttfamily") continue;
    else {
      const next = fontSwitch(command.name, result, base);
      if (!next) throw new TikzError(`看不懂字体设置 \\${command.name}。`);
      result = next;
    }
  }
}

interface Piece {
  kind: "han" | "word" | "space" | "break";
  box: Box;
  tightBefore?: boolean;
  tightAfter?: boolean;
  /** May not start a line. */
  noStart?: boolean;
  /** The half of a wide sign that is empty, which is left out at that end of a line. */
  half?: "left" | "right";
}

function textPieces(text: string, start: Font, context: LabelContext, nesting = 0): Piece[] {
  if (nesting > 20) throw new TikzError("标注里的括号嵌套太深。");
  const pieces: Piece[] = [];
  let font = start, at = 0;
  const word = (box: Box, char = "") => pieces.push({ kind: "word", box, ...edges(char) });
  const inner = (body: string, inside: Font) => textPieces(body, inside, context, nesting + 1);
  while (at < text.length) {
    const c = text[at];
    if (/\s/.test(c)) {
      at = skipSpace(text, at);
      pieces.push({ kind: "space", box: empty(font.size / 3) });
    } else if (c === "~") { word(empty(font.size / 3)); at++; }
    else if (c === "{") {
      const group = readGroup(text, at, "{")!;
      pieces.push(...inner(group.body, font));
      at = group.end;
    } else if (c === "$") {
      const double = text[at + 1] === "$" ? 2 : 1;
      let end = at + double;
      while (end < text.length && text[end] !== "$") end += text[end] === "\\" ? 2 : 1;
      if (end >= text.length) throw new TikzError("标注里的“$”没有成对。");
      word(mathBox(text.slice(at + double, end), font, context, 0, nesting + 1));
      at = end + double;
    } else if (c === "\\") {
      const { name, end } = readCommand(text, at)!;
      at = /^[A-Za-z]/.test(name) ? skipSpace(text, end) : end;
      const args = argumentsAt(text, at);
      const next = fontSwitch(name, font, context.base);
      if (name === "\\" || name === "newline" || name === "par") { args.optional(); pieces.push({ kind: "break", box: empty() }); }
      else if (next) font = next;
      else if (LITERAL.has(name)) word(charBox(name, font));
      else if (Object.hasOwn(SPACES, name)) word(empty(SPACES[name] * font.size));
      else if (NEUTRAL.has(name)) continue;
      else if (name === "textbf") pieces.push(...inner(args.read(name), { ...font, bold: true }));
      else if (name === "textit" || name === "emph") pieces.push(...inner(args.read(name), { ...font, italic: true }));
      else if (name === "textsf") pieces.push(...inner(args.read(name), { ...font, han: "hei" }));
      else if (name === "textrm" || name === "textnormal" || name === "text" || name === "mbox" || name === "hbox") pieces.push(...inner(args.read(name), name === "textrm" ? { ...font, bold: false, italic: false } : font));
      else if (name === "ensuremath") word(mathBox(args.read(name), font, context, 0, nesting + 1));
      else if (name === "textcolor" || name === "color") {
        const value = args.read(name), color = findColor(value, context.colors);
        if (!color) throw new TikzError(`没有颜色“${value}”。`);
        if (name === "color") font = { ...font, color };
        else pieces.push(...inner(args.read(name), { ...font, color }));
      } else if (name === "textcircled") word(circled(row(inner(args.read(name), font).map(piece => piece.box)), font));
      else if (name === "phantom") word({ ...row(inner(args.read(name), font).map(piece => piece.box)), inks: [] });
      else if (name === "strut") word({ width: 0, height: 0.7 * LINE * font.size, depth: 0.3 * LINE * font.size, inks: [] });
      else if (name === "hspace" || name === "hskip") word(empty(evaluate(args.read(name), font.size).value));
      else if (name === "fontsize") { font = readFont(`\\fontsize{${args.read(name)}}{${args.read(name)}}`, font, context.base); }
      else if (name === "underline") word(underlined(row(inner(args.read(name), font).map(piece => piece.box)), font));
      else if (SYMBOLS.has(name)) word(mathBox(`\\${name}`, font, context, 0, nesting + 1));
      else if (name === "textdegree") word(charBox("°", font));
      else if (name === "ce") word(mathBox(`\\mathrm{${chemistry(args.read(name))}}`, font, context, 0, nesting + 1));
      else if (name === "SI" || name === "qty") { const value = args.read(name); word(mathBox(`${value}\\,\\mathrm{${args.read(name)}}`, font, context, 0, nesting + 1)); }
      else if (name === "shortstack") { args.optional(); word(grid(args.read(name).split("\\\\").map(line => [row(inner(line, font).map(piece => piece.box))]), "c", font.size, 1.2)); }
      else if (name === "begin") {
        const kind = args.read(name), table = tableAt(text, args.end(), kind);
        word(grid(table.rows.map(cells => cells.map(cell => row(spaced(trim(inner(cell, font)), font).map(piece => piece.box)))), table.columns, font.size, LINE, TABLE_GAP * font.size));
        at = table.end;
        continue;
      }
      else throw new TikzError(`标注里还不支持 \\${name}。`);
      at = Math.max(at, args.end());
    } else if (c === "}") throw new TikzError("标注里多了一个“}”。");
    else if (script(text, at)) {
      let source = "{}";
      for (let next = script(text, at); next; next = script(text, at)) { source += next.source; at = next.end; }
      pieces.push({ kind: "word", box: mathBox(source, font, context, 0, nesting + 1), tightBefore: true });
    } else if (c === "≠" || c === "∉") { word(mathBox(c, font, context, 0, nesting + 1)); at++; }
    else {
      const ligature = ["---", "--", "``", "''"].find(value => text.startsWith(value, at));
      const char = ligature ? { "---": "—", "--": "–", "``": "“", "''": "”" }[ligature]! : [...text.slice(at, at + 2)][0];
      at += ligature?.length ?? char.length;
      if (isHan(char) && !ligature) pieces.push({ kind: "han", box: charBox(char, font), ...edges(char) });
      else word(ligature ? glyphBox(font.bold ? "Main-Bold" : "Main-Regular", char, font.size, font.color) : char === "'" ? glyphBox("Main-Regular", "’", font.size, font.color) : charBox(char, font), char);
    }
  }
  return pieces;
}

const underlined = (box: Box, font: Font): Box => ({
  ...box, depth: box.depth + 0.2 * font.size,
  inks: [...box.inks, { type: "rule", x: 0, y: -box.depth - 0.16 * font.size, width: box.width, height: 0.04 * font.size, color: font.color }]
});

/** Rows of boxes in columns, with the middle of the whole at the height of a minus sign. */
function grid(rows: readonly (readonly Box[])[], columns: string, size: number, line: number, gap = 0): Box {
  const count = Math.max(...rows.map(cells => cells.length)), widths = Array.from({ length: count }, (_, i) => Math.max(0, ...rows.map(cells => cells[i]?.width ?? 0)));
  const lines = rows.map(cells => row(cells.map(cell => ({ ...cell, width: 0 })))), drops = [0];
  for (let i = 1; i < rows.length; i++) drops.push(drops[i - 1] + Math.max(line * size, lines[i - 1].depth + lines[i].height + 0.1 * size));
  const out = empty(widths.reduce((sum, width) => sum + width, 0) + gap * (count - 1)), low = drops[drops.length - 1] + lines[lines.length - 1].depth;
  const base = 0.25 * size + (low - lines[0].height) / 2;
  rows.forEach((cells, i) => {
    let x = 0;
    cells.forEach((cell, k) => {
      const spare = widths[k] - cell.width, align = columns[Math.min(k, columns.length - 1)];
      out.inks.push(...moved(cell, x + (align === "l" ? 0 : align === "r" ? spare : spare / 2), base - drops[i]));
      x += widths[k] + gap;
    });
  });
  return { ...out, height: base + lines[0].height, depth: low - base };
}

/** The cells of a table without rules, whose `\\begin{…}` ends at `at`. */
function tableAt(text: string, at: number, name: string): { rows: string[][]; columns: string; brace: boolean; end: number } {
  const brace = name === "cases", spec = name === "tabular" || name === "array" ? readGroup(text, readGroup(text, at, "[")?.end ?? at, "{") : undefined;
  const columns = brace ? "l" : spec ? spec.body.replace(/[\s@{}]/g, "") : "c", start = spec?.end ?? at, close = text.indexOf(`\\end{${name}}`, start);
  if (!/^(tabular|array|cases|matrix|aligned)$/.test(name) || !/^[lcr]+$/.test(columns)) throw new TikzError(`标注里还不支持 \\begin{${name}}${spec ? `{${spec.body}}` : ""}。`);
  if (close < 0) throw new TikzError(`标注里的 \\begin{${name}} 没有对应的 \\end。`);
  const body = text.slice(start, close);
  if (/\\(hline|cline|multicolumn|multirow|begin)(?![A-Za-z])/.test(body)) throw new TikzError("标注里的表格还不支持画线、合并单元格和嵌套。");
  const rows = splitTop(body.replaceAll("\\\\", "\u0000"), "\u0000").map(line => splitTop(line, "&").map(cell => cell.trim()));
  if (rows.length > 1 && rows[rows.length - 1].every(cell => !cell)) rows.pop();
  return { rows, columns: name === "aligned" ? "rl" : columns, brace, end: close + `\\end{${name}}`.length };
}

/** Lays out a label; its baseline is that of its last line, as in TikZ. */
export function labelBox(text: string, font: Font, context: LabelContext): Box {
  const lines: Piece[][] = [[]];
  for (const piece of textPieces(text, font, context)) {
    if (piece.kind === "break") lines.push([]);
    else lines[lines.length - 1].push(piece);
  }
  const boxes = lines.flatMap(line => wrap(trim(line), font, context.width)).map(line => row(spaced(halved(line), font).map(piece => piece.box)));
  if (boxes.length > 1 && !boxes[boxes.length - 1].inks.length && !boxes[boxes.length - 1].width) boxes.pop();
  const width = context.width ?? Math.max(...boxes.map(box => box.width));
  const place = (box: Box) => context.align === "left" ? 0 : (width - box.width) * (context.align === "right" ? 1 : 0.5);
  const last = boxes[boxes.length - 1];
  const out: Box = { width, height: last.height, depth: last.depth, inks: moved(last, place(last), 0) };
  for (let i = boxes.length - 2, y = 0; i >= 0; i--) {
    y += Math.max(LINE * font.size, boxes[i].depth + boxes[i + 1].height + 1);
    out.inks.push(...moved(boxes[i], place(boxes[i]), y));
    out.height = y + boxes[i].height;
  }
  return out;
}

const trim = (line: Piece[]): Piece[] => {
  const from = line.findIndex(piece => piece.kind !== "space"), to = line.findLastIndex(piece => piece.kind !== "space");
  return from < 0 ? [] : line.slice(from, to + 1);
};

/** Leaves out the empty half of wide signs at the ends of a line, so "？" alone is centered. */
function halved(line: Piece[]): Piece[] {
  return line.map((piece, i) => {
    const half = piece.box.width / 2;
    if (i === line.length - 1 && piece.half === "right") return { ...piece, box: { ...piece.box, width: half } };
    if (!i && piece.half === "left") return { ...piece, box: { ...piece.box, width: half, inks: moved(piece.box, -half, 0) } };
    return piece;
  });
}

/** Chinese needs no spaces between its characters, and a little room next to anything else. */
function spaced(line: Piece[], font: Font): Piece[] {
  return line.flatMap((piece, i) => {
    const before = line[i - 1], after = line[i + 1];
    if (piece.kind === "space") return before?.kind === "han" || after?.kind === "han" ? (before?.kind === after?.kind ? [] : [{ ...piece, box: empty(font.size / 3) }]) : [piece];
    const gap = before && before.kind !== "space" && before.kind !== piece.kind && !before.tightAfter && !piece.tightBefore && before.box.width > 0 && piece.box.width > 0;
    return gap ? [{ kind: "space", box: empty(font.size / 3) } as Piece, piece] : [piece];
  });
}

function wrap(line: Piece[], font: Font, width: number | undefined): Piece[][] {
  const measure = (pieces: Piece[]) => row(spaced(pieces, font).map(piece => piece.box)).width;
  if (width === undefined || measure(line) <= width + 0.01) return [line];
  const lines: Piece[][] = [];
  let current: Piece[] = [], unit: Piece[] = [];
  const settle = () => {
    if (current.length && measure(trim([...current, ...unit])) > width + 0.01) { lines.push(trim(current)); current = unit[0]?.kind === "space" ? [] : unit; }
    else current = [...current, ...unit];
    unit = [];
  };
  line.forEach((piece, i) => {
    const before = line[i - 1];
    if (unit.length && (piece.kind === "space" || before.kind === "space" || (piece.kind === "han" || before.kind === "han") && !piece.noStart)) settle();
    unit.push(piece);
  });
  settle();
  return [...lines, trim(current)].filter(pieces => pieces.length);
}

interface Atom { cls: AtomClass; box: Box; italic: number; char: boolean }
const SCRIPT = [1, 0.7, 0.5, 0.5];

function mathBox(text: string, font: Font, context: LabelContext, level: number, nesting: number): Box {
  return joined(mathAtoms(text, font, context, level, nesting), font.size * SCRIPT[level], level);
}

function joined(atoms: Atom[], size: number, level: number): Box {
  // Spaces add to the distance between the signs around them but do not change it.
  const signs = atoms.filter(atom => atom.cls !== "space"), classes = signs.map(atom => atom.cls);
  signs.forEach((_, i) => {
    // A sign with nothing to join is an ordinary one, as in "-1".
    if (classes[i] === "bin" && (i === 0 || ["bin", "op", "rel", "open", "punct"].includes(classes[i - 1]) || i === signs.length - 1 || ["rel", "close", "punct"].includes(classes[i + 1]))) classes[i] = "ord";
  });
  let next = 0;
  return row(atoms.flatMap(atom => {
    if (atom.cls === "space") return [atom.box];
    const i = next++, a = classes[i - 1], b = classes[i];
    if (!i || a === "open" || b === "close" || b === "punct") return [atom.box];
    let mu = 0;
    if ((a === "op" && b !== "open") || (b === "op" && a !== "rel" && a !== "bin")) mu = 3;
    // Indexes are set without these spaces.
    if (level < 1) {
      if (a === "punct" || (a === "inner" || b === "inner") && a !== "rel" && b !== "rel" && a !== "bin" && b !== "bin") mu = Math.max(mu, 3);
      if (a === "bin" || b === "bin") mu = 4;
      if ((a === "rel") !== (b === "rel")) mu = 5;
    }
    return mu ? [empty(mu * size / 18), atom.box] : [atom.box];
  }));
}

function mathAtoms(formula: string, start: Font, context: LabelContext, level: number, nesting: number, upright = false): Atom[] {
  if (nesting > 20) throw new TikzError("标注里的括号嵌套太深。");
  const atoms: Atom[] = [], text = plainScripts(formula);
  let font = start, roman = upright, at = 0, display = false;
  const size = () => font.size * SCRIPT[level];
  const sized = (): Font => ({ ...font, size: size() });
  const push = (cls: AtomClass, box: Box, italic = 0, char = false) => atoms.push({ cls, box, italic, char });
  const sub = (body: string, next = level, rm = roman) => joined(mathAtoms(body, font, context, next, nesting + 1, rm), font.size * SCRIPT[next], next);

  const symbol = (raw: string, forced?: AtomClass) => {
    const char = raw === "-" ? "−" : raw === "*" ? "∗" : raw === "|" ? "∣" : Object.hasOwn(ALIASES, raw) ? ALIASES[raw] : raw;
    const cls = forced ?? CHAR_CLASS.get(char) ?? "ord";
    // Signs such as the dots of \ldots are no Chinese ones here.
    if (isHan(char) && !Object.hasOwn(GLYPHS["Main-Regular"], char)) return push("ord", hanBox(char, sized()));
    if (char === "≠" || char === "∉") {
      const box = glyphBox("Main-Regular", char === "≠" ? "=" : "∈", size(), font.color), slash = 0.04 * size();
      const middle = box.width / 2, axis = 0.25 * size(), reach = 0.22 * size();
      return push("rel", { ...box, height: Math.max(box.height, 0.7 * size()), depth: Math.max(box.depth, 0.2 * size()), inks: [...box.inks, { type: "line", x: 0, y: 0, width: slash, color: font.color, points: [[middle - reach, axis - 2 * reach], [middle + reach, axis + 2 * reach]] }] });
    }
    const letter = /^[A-Za-z]$/.test(char);
    const order: GlyphFont[] = font.bold ? ["Main-Bold", "Math-Italic", "Main-Regular", "AMS-Regular"]
      : letter ? [roman ? "Main-Regular" : "Math-Italic"] : ["Main-Regular", "Size1-Regular", "Math-Italic", "AMS-Regular"];
    const found = order.find(name => Object.hasOwn(GLYPHS[name], char));
    if (!found && isWide(char)) return push("ord", hanBox(char, sized()));
    if (!found) throw new TikzError(`标注里的“${raw}”还画不了。`);
    const { italic, ...box } = glyphBox(found, char, size(), font.color);
    return push(cls, { ...box, width: box.width + italic }, italic, true);
  };

  /** Small signs centered over something. */
  const dotted = (body: string, sign: string) => {
    const box = sub(body), mark = row([...sign].map(char => glyphBox("Main-Regular", char, size(), font.color))), up = Math.max(0, box.height - 0.43 * size());
    push("ord", { ...box, height: Math.max(box.height, up + mark.height), inks: [...box.inks, ...moved(mark, (box.width - mark.width) / 2, up)] });
  };

  /** An arrow as long as what is written over and under it. */
  const longArrow = (above: string, below: string, sign: "→" | "=") => {
    const next = Math.min(3, level + 1), top = sub(above, next), low = sub(below, next), s = size(), axis = 0.25 * s, thick = 0.04 * s;
    const width = Math.max(s, Math.max(top.width, low.width) + 0.7 * s), line = (points: [number, number][]): Ink => ({ type: "line", x: 0, y: 0, width: thick, color: font.color, points });
    const marks = sign === "=" ? [-0.1, 0.1].map(y => line([[0, axis + y * s], [width, axis + y * s]]))
      : [line([[0, axis], [width, axis]]), line([[width - 0.22 * s, axis + 0.18 * s], [width, axis], [width - 0.22 * s, axis - 0.18 * s]])];
    const up = axis + 0.2 * s + top.depth, down = low.inks.length ? 0.2 * s - axis + low.height : 0;
    push("rel", { width, height: top.inks.length ? up + top.height : 0.5 * s, depth: down + low.depth, inks: [...marks, ...moved(top, (width - top.width) / 2, up), ...moved(low, (width - low.width) / 2, -down)] });
  };

  const over = (body: string, kind: "bar" | "arrow" | "arc" | "hat" | "wide") => {
    const box = sub(body), s = size(), color = font.color, thick = 0.04 * s, y = box.height + 0.12 * s, w = box.width;
    const line = (points: [number, number][], curved = false): Ink => ({ type: "line", x: 0, y: 0, width: thick, color, points, curved });
    const marks: Ink[] = kind === "bar" ? [line([[0.04 * s, y], [w - 0.02 * s, y]])]
      : kind === "arrow" ? [line([[0.04 * s, y + 0.08 * s], [w, y + 0.08 * s]]), line([[w - 0.14 * s, y + 0.17 * s], [w, y + 0.08 * s], [w - 0.14 * s, y - 0.01 * s]])]
      : kind === "arc" ? [line([[0, y], [w / 3, y + 0.2 * s], [2 * w / 3, y + 0.2 * s], [w, y]], true)]
      : kind === "wide" ? [line([[0.02 * s, y + 0.02 * s], [w / 2, y + 0.2 * s], [w - 0.02 * s, y + 0.02 * s]])]
      : [line([[w / 2 - 0.16 * s, y], [w / 2, y + 0.14 * s], [w / 2 + 0.16 * s, y]])];
    push("ord", { ...box, height: box.height + (kind === "bar" ? 0.2 : 0.32) * s, inks: [...box.inks, ...marks] });
  };

  const fraction = (top: string, bottom: string, next: number) => {
    const a = sub(top, next), b = sub(bottom, next), s = size(), axis = 0.25 * s, rule = 0.04 * s, gap = (next === level ? 3 : 1.5) * rule;
    const width = Math.max(a.width, b.width), up = Math.max((next === level ? 0.677 : 0.394) * s, axis + rule / 2 + gap + a.depth), down = Math.max((next === level ? 0.686 : 0.345) * s, b.height + gap + rule / 2 - axis);
    const side = 0.12 * s;
    push("inner", {
      width: width + 2 * side, height: up + a.height, depth: down + b.depth,
      inks: [...moved(a, side + (width - a.width) / 2, up), ...moved(b, side + (width - b.width) / 2, -down), { type: "rule", x: side, y: axis - rule / 2, width, height: rule, color: font.color }]
    });
  };

  const root = (body: string, index: string | undefined) => {
    const box = sub(body), s = size(), thick = 0.04 * s, top = Math.max(box.height, 0.43 * s) + 0.12 * s, low = -box.depth - 0.06 * s;
    const mark = index ? sub(index, Math.min(3, level + 2)) : empty(), left = Math.max(0, mark.width - 0.35 * s), hook = left + 0.833 * s;
    const line = (points: [number, number][], width: number): Ink => ({ type: "line", x: 0, y: 0, width, color: font.color, points });
    push("ord", {
      width: hook + box.width + 0.04 * s, height: top + 0.08 * s, depth: box.depth + 0.1 * s,
      inks: [
        line([[left + 0.06 * s, low + 0.44 * (top - low)], [left + 0.2 * s, low + 0.52 * (top - low)]], thick), line([[left + 0.2 * s, low + 0.52 * (top - low)], [left + 0.38 * s, low]], 1.8 * thick),
        line([[left + 0.38 * s, low], [hook - 0.06 * s, top], [hook + box.width + 0.04 * s, top]], thick),
        ...moved(mark, 0, low + 0.62 * (top - low)), ...moved(box, hook, 0)
      ]
    });
  };

  /** Parentheses as tall as what they enclose. */
  const fence = (token: string, cls: AtomClass, content: Box | undefined, factor = 1) => {
    const char = token.replace(/^\\/, "");
    if (char === ".") return;
    const known = SYMBOLS.get(char)?.char ?? (char === "|" ? "∣" : char);
    const { italic: _, ...box } = glyphBox("Main-Regular", known, size(), font.color);
    const axis = 0.25 * size(), needed = content ? 2 * Math.max(content.height - axis, content.depth + axis) : 0;
    const stretch = Math.max(factor, needed * 0.9 / size(), 1);
    push(cls, {
      ...box, height: axis + (box.height - axis) * stretch, depth: (box.depth + axis) * stretch - axis,
      inks: box.inks.map(ink => ink.type === "glyph" ? { ...ink, stretch, y: axis - axis * stretch } : ink)
    });
  };

  while ((at = skipSpace(text, at)) < text.length) {
    const c = text[at];
    if (c === "^" || c === "_" || c === "'") {
      if (!atoms.length) push("ord", empty());
      const base = atoms[atoms.length - 1], next = Math.min(3, level + 1), s = size(), small = font.size * SCRIPT[next];
      let above: string | undefined, below: string | undefined;
      for (;;) {
        at = skipSpace(text, at);
        if (text[at] === "'") { above = `${above ?? ""}\\prime `; at++; continue; }
        if (text[at] !== "^" && text[at] !== "_") break;
        const up = text[at] === "^", args = argumentsAt(text, at + 1), body = args.read(text[at]);
        // x'^2 is one superscript; x^2^3 is a mistake.
        if (up ? above !== undefined && !/^(\\prime )+$/.test(above) : below !== undefined) throw new TikzError(`标注里连着写了两个“${text[at]}”。`);
        if (up) above = `${above ?? ""}${body}`; else below = body;
        at = args.end();
      }
      const high = above === undefined ? undefined : sub(above, next), low = below === undefined ? undefined : sub(below, next);
      let up = Math.max(0.413 * s, base.char ? 0 : base.box.height - 0.386 * small, high ? high.depth + 0.108 * s : 0);
      let down = Math.max((high ? 0.247 : 0.15) * s, base.char ? 0 : base.box.depth + 0.05 * small, low && !high ? low.height - 0.344 * s : 0);
      if (high && low) {
        const lack = 0.16 * s - (up - high.depth - (low.height - down));
        if (lack > 0) { down += lack; const lift = 0.344 * s - (up - high.depth); if (lift > 0) { up += lift; down -= lift; } }
      }
      const tail = base.box.width - (low ? base.italic : 0);
      const width = Math.max(high ? base.box.width + high.width : 0, low ? tail + low.width : 0) + 0.05 * s;
      atoms[atoms.length - 1] = {
        ...base, italic: 0, char: false,
        box: {
          width, height: Math.max(base.box.height, high ? up + high.height : 0), depth: Math.max(base.box.depth, low ? down + low.depth : 0),
          inks: [...base.box.inks, ...(high ? moved(high, base.box.width, up) : []), ...(low ? moved(low, tail, -down) : [])]
        }
      };
    } else if (c === "{") {
      const group = readGroup(text, at, "{")!;
      push("ord", sub(group.body));
      at = group.end;
    } else if (c === "}") throw new TikzError("标注里多了一个“}”。");
    else if (c === "~") { push("space", empty(size() / 3)); at++; }
    else if (c !== "\\") {
      const char = [...text.slice(at, at + 2)][0];
      at += char.length;
      symbol(char);
    } else {
      const { name, end } = readCommand(text, at)!;
      at = end;
      const args = argumentsAt(text, at), known = SYMBOLS.get(name);
      if (known) symbol(known.char, known.cls);
      else if (FUNCTION_NAMES.has(name)) push("op", sub(name, level, true));
      else if (LITERAL.has(name)) symbol(name, name === "{" ? "open" : name === "}" ? "close" : "ord");
      else if (Object.hasOwn(SPACES, name)) push("space", empty(SPACES[name] * size()));
      else if (name === "ne" || name === "neq") symbol("≠");
      else if (name === "notin") symbol("∉");
      else if (name === "not") { const next = args.read(name); if (next !== "=" && next !== "\\in") throw new TikzError(`标注里还不支持 \\not${next}。`); symbol(next === "=" ? "≠" : "∉"); }
      else if (name === "frac" && !display || name === "tfrac") fraction(args.read(name), args.read(name), Math.min(3, level + 1));
      else if (name === "frac" || name === "dfrac") fraction(args.read(name), args.read(name), level);
      else if (name === "sqrt") { const index = args.optional(); root(args.read(name), index); }
      else if (name === "overline" || name === "bar") over(args.read(name), "bar");
      else if (name === "vec" || name === "overrightarrow") over(args.read(name), "arrow");
      else if (name === "overarc" || name === "wideparen") over(args.read(name), "arc");
      else if (name === "hat" || name === "widehat") over(args.read(name), name === "hat" ? "hat" : "wide");
      else if (name === "dot" || name === "ddot") dotted(args.read(name), name === "dot" ? "˙" : "˙˙");
      else if (name === "xrightarrow" || name === "xlongequal") { const below = args.optional() ?? ""; longArrow(args.read(name), below, name === "xrightarrow" ? "→" : "="); }
      else if (name === "ce") push("ord", sub(chemistry(args.read(name)), level, true));
      else if (name === "begin") {
        const kind = args.read(name), table = tableAt(text, args.end(), kind);
        const body = grid(table.rows.map(cells => cells.map(cell => sub(cell))), table.columns, size(), 1.3, table.columns === "rl" ? 0 : size());
        if (table.brace) { fence("\\{", "open", body); push("space", empty(size() / 6)); }
        push("inner", body);
        at = table.end;
        continue;
      }
      else if (name === "underline") push("ord", underlined(sub(args.read(name)), sized()));
      else if (name === "mathrm" || name === "operatorname") push(name === "mathrm" ? "ord" : "op", sub(args.read(name), level, true));
      else if (name === "mathit" || name === "mathnormal") push("ord", sub(args.read(name), level, false));
      else if (name === "mathbf" || name === "boldsymbol" || name === "bm") { const body = args.read(name), saved = font; font = { ...font, bold: true }; const box = sub(body); font = saved; push("ord", box); }
      else if (["text", "textrm", "textit", "textbf", "mbox", "hbox", "textnormal"].includes(name)) {
        const inside = { ...sized(), bold: name === "textbf", italic: name === "textit" };
        push("ord", row(spaced(textPieces(args.read(name), inside, context, nesting + 1), inside).map(piece => piece.box)));
      } else if (name === "textcircled") { const body = args.read(name); push("ord", circled(row(textPieces(body, sized(), context, nesting + 1).map(piece => piece.box)), sized())); }
      else if (name === "textcolor" || name === "color") {
        const value = args.read(name), color = findColor(value, context.colors);
        if (!color) throw new TikzError(`没有颜色“${value}”。`);
        if (name === "color") font = { ...font, color };
        else { const saved = font; font = { ...font, color }; const box = sub(args.read(name)); font = saved; push("ord", box); }
      } else if (name === "left") {
        const open = args.read(name);
        let depth = 1, scan = args.end();
        const from = scan;
        while (depth) {
          const found = /\\(left|right)(?![A-Za-z])/.exec(text.slice(scan));
          if (!found) throw new TikzError("标注里的 \\left 没有对应的 \\right。");
          depth += found[1] === "left" ? 1 : -1;
          scan += found.index + found[0].length;
        }
        const content = sub(text.slice(from, scan - "\\right".length)), close = argumentsAt(text, scan);
        fence(open, "open", content);
        push("ord", content);
        fence(close.read("right"), "close", content);
        at = close.end();
        continue;
      } else if (/^([bB]ig|[bB]igg)[lrm]?$/.test(name)) {
        const token = args.read(name);
        fence(token, name.endsWith("l") ? "open" : name.endsWith("r") ? "close" : "ord", undefined, { big: 1.2, Big: 1.8, bigg: 2.4, Bigg: 3 }[name.replace(/[lrm]$/, "")]);
      } else if (name === "displaystyle" || name === "textstyle") display = name === "displaystyle" && level === 0;
      else if (name === "rm") roman = true;
      else if (name === "bf") font = { ...font, bold: true };
      else if (name === "it") roman = false;
      else if (Object.hasOwn(SIZES, name)) throw new TikzError(`公式里不能用 \\${name}。`);
      else if (!NEUTRAL.has(name)) throw new TikzError(`标注里还不支持 \\${name}。`);
      at = Math.max(at, args.end());
    }
  }
  return atoms;
}
