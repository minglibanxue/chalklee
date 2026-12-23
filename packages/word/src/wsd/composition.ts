import type { WordInline, WordParagraph, WordPrintMathRun, WordPrintTypography } from "../model";
import { ruleField } from "./choices";
import { alignmentMark } from "./equationSizes";
import { paperScale } from "./metrics";
import { legacyCjkFaces } from "./styles";

interface Piece {
  text: string;
  math: boolean;
  face?: WordPrintMathRun["face"];
  blank?: WordPrintMathRun["blank"];
  before?: number;
  after?: number;
  width?: number;
  punctuation?: number;
  hanging?: number;
  softHang?: number;
  terminalBearing?: boolean;
  beforeEquation?: boolean;
  rightBearing?: number;
  leftBearing?: number;
  unary?: boolean;
}

// Approximate advances in em when a mathematical face is unavailable.
// Keep the original characters, including the short hyphen used for minus.
const advance = new Map(Object.entries({
  "=": .8, "+": .78, "-": .78, "−": .78, "×": .73, "÷": .78, "±": .78,
  ">": .87, "<": .87, "≥": .87, "≤": .85, "≠": .8, "∵": .75, "∴": .75, "∠": .76, "△": .75, "▱": .824,
  "∪": .77, "∩": .77, "∈": .76, "∉": .77, "⊥": 1, "∥": .69, "⋅": .28, "∣": .4, "∞": .84,
  "≈": .8, "≌": .8, "∼": .8, "∽": .8, "∾": .8, "≡": .8,
  "→": .8, "⇔": 1.03, "∀": .77, "∃": .77, ";": .28, ":": .28, ",": .35, "(": .39, ")": .39,
  "°": .3, "′": .26, "″": .43, "'": .25, "∶": .4, "{": .516, "}": .5
}));
const operators = "=+−±×÷<>≤≥≠≈≡≌∼∽∾∈∉⊥∥∣∪∩⋅∵∴→↔∀∃*,;:-";
const signs = new Map(Object.entries({
  "<": "lt", ">": "gt", "≤": "le", "≥": "ge", "∥": "parallel", "+": "plus", "-": "minus", "=": "equal"
}));
const mathTokens = new RegExp("([\t∠△▱∶⋯(){}\\[\\]°′″" + operators + "])");
const punctuation = /^[，、；：．]$/;
const proseTokens = /([\t\u2004，、；：。？！“”‘’（）［］｛｝〈〉《》「」『』【】〔〕〖〗〝〞]|(?<![A-Z])．)/;
// Only split a word at a CJK boundary, keeping labels like A． intact.
const mixedTokens = /((?<=\p{Script=Han})[A-Za-z]+|[A-Za-z]+(?=\p{Script=Han})|\d+| +|~)/u;
const sentenceEnd = /^[。．？！]$/;
// Enclosed numbers and full-width signs in prose use the same
// boundary spacing as adjacent Han.
const han = /[\p{Script=Han}＝＋－＜＞①-⑳]/u;
const gap = .18;

/** Fallback side bearings in the engineering alphabet. The ink at
 * the end of an italic name may extend past the last letter's cell. */
function capitalOverhang(letter: string) {
  return /[MNW]/.test(letter) ? .13 : /[CFHIJKTUXYZ]/.test(letter) ? .08 : /[ABDEGPV]/.test(letter) ? .02 : 0;
}

// Ink beyond the advance is shared with ordinary word spacing. At
// a font change before a compact mark there may be no gap to absorb it.
function italicBearing(letter: string) {
  if (/[MN]/.test(letter)) return .127;
  if (/[HK]/.test(letter)) return .096;
  if (/[CFITZ]/.test(letter)) return .072;
  if (/[XY]/.test(letter)) return .057;
  if (/[BG]/.test(letter)) return .025;
  if (/[PV]/.test(letter)) return .018;
  return letter === "W" ? .116 : letter === "E" ? .042 : letter === "D" ? .006 : 0;
}

// Advances for the engineering alphabet, in thousandths of an em.
// Geometric labels can contain a long run of adjoining italic capitals.
// Keep their individual advances before applying pair adjustments.
const latinAdvances = [
  [774,728,737,788,721,667,802,780,376,490,786,635,943,754,823,700,832,783,605,763,754,801,1130,791,843,611,
   543,577,469,568,492,332,533,597,286,313,571,300,882,601,551,613,595,405,417,398,594,580,816,600,600,468],
  [766,706,716,776,687,666,786,750,378,458,775,627,886,720,786,709,806,735,630,706,716,835,1023,776,796,609,
   541,454,493,542,478,311,448,547,333,323,527,299,885,607,512,522,477,476,442,371,604,516,727,562,522,485]
];
function capitalKern(pair: string, italic: boolean) {
  if (pair === "VA") return italic ? .2 : .1;
  if (pair === "PA") return .135;
  if (pair === "AT" || pair === "TA") return .1;
  if (!italic) return 0;
  if (pair === "DA") return .1;
  if (pair === "CD") return .03;
  return /^(BA|DB|DD|DE|PI)$/.test(pair) ? .05 : 0;
}

/** When an older direct alphabet survives a change to the Roman
 * scheme, its characters use CJK advances in the print layout. */
export function cjkAlphabet(face: Piece["face"], typography?: WordPrintTypography) {
  return face === "fzletter" && typography?.variableFace === "Times New Roman";
}

/** A paragraph's Latin font contributes no extra line height if all
 * its letters occupy CJK cells. An option grid measures its labels and
 * symbol runs separately. Ordinary prose can still contain Latin text
 * before, after or between runs sharing the same style. */
export function usesCjkCells(inlines: WordInline[], runs: WordPrintMathRun[], options: boolean, typography?: WordPrintTypography) {
  if (!runs.some(run => cjkAlphabet(run.face, typography))) return false;
  if (options) return runs.every(run => run.face === "fzletter" || run.face === "PM Extra") &&
    inlines.every(node => node.kind === "text");
  let cursor = 0;
  for (const [index, inline] of inlines.entries()) {
    if (inline.kind !== "text") return false;
    let offset = 0;
    while (runs[cursor]?.inline === index) {
      const run = runs[cursor++];
      if (run.face !== "fzletter" || /[!-~]/.test(inline.text.slice(offset, run.start))) return false;
      offset = run.end;
    }
    if (/[!-~]/.test(inline.text.slice(offset))) return false;
  }
  return cursor === runs.length;
}

function fenceBearing(letter: string) {
  return /[MN]/.test(letter) ? .22 : /[A-Z]/.test(letter) ? .15 : .09;
}

/** Group similar advances for the most common mathematical alphabets.
 * Use the browser's natural widths for ordinary text, long runs and
 * unknown characters. Grouped variables still wrap as a single word. */
function variableWidth(text: string, face: Piece["face"], italic: boolean, typography?: WordPrintTypography) {
  if (face === "FS Math Type" && /^ +$/.test(text)) return (italic ? .427 : .385) * text.length;
  if ((face !== "fzletter" && face !== "FS Math Type") || text.length > 12) return;
  const compact = face === "fzletter";
  if (cjkAlphabet(face, typography) && /^[a-zA-Z0-9.α-ω]+$/.test(text)) {
    return (text.length + (text.match(/[α-ω]/g)?.length ?? 0)) / 2;
  }
  let width = 0, last = "";
  for (const c of text) {
    if (!compact && /^[A-Za-z]$/.test(c)) {
      const index = c.charCodeAt(0) - (c < "a" ? 65 : 97 - 26);
      width += latinAdvances[+italic][index] / 1000 - capitalKern(last + c, italic);
    } else if (/^[0-9]$/.test(c)) {
      width += compact ? c === "1" ? .43 : /[048]/.test(c) ? .48 : .45 : c === "1" ? italic ? .428 : .46 : .5;
    } else if (c === ".") width += compact ? .25 : italic ? .245 : .323;
    else if (/^[A-Z]$/.test(c)) {
      if (c === "I") width += .38;
      else if (c === "J") width += .47;
      else if (c === "W") width += 1;
      else if (c === "M" || italic && c === "N") width += .88;
      else if (/[LSZ]/.test(c)) width += .62;
      else if (/[ADGKOQVXY]/.test(c)) width += .79;
      else if (/[BC]/.test(c)) width += italic ? .68 : .64;
      else width += .72;
    } else if (/^[a-zα-ω]$/.test(c)) {
      if (c === "ι" || /[ijl]/.test(c)) width += compact ? .25 : .31;
      else if (c === "m") width += .82;
      else if (c === "w") width += .75;
      else if (c === "t") width += .36;
      else if (c === "f") width += italic ? .49 : .32;
      else if (c === "n") width += .54;
      else if (/[xμ]/.test(c)) width += compact ? .57 : .56;
      else if (c === "β" && !compact) width += italic ? .56 : .47;
      else if (/[cs]/.test(c)) width += .4;
      else if (/[bekrαβλ]/.test(c) && compact) width += .46;
      else width += .52;
    } else return;
    last = c;
  }
  return width;
}

export function mathOperator(text: string) {
  return text.length === 1 && operators.includes(text);
}

/** Fraction of a capital's advance available under its right side. */
function subscriptInset(base: string) {
  if (!/^[A-Z]$/.test(base)) return 0;
  return /[FPT]/.test(base) ? .2 : /[IJU]/.test(base) ? .1 : /[VY]/.test(base) ? .25 : base === "W" ? .125 : 0;
}

/** A numeric index occupies its own reduced advance after the base.
 * MathML's fixed script space accumulates between consecutive indexed
 * points. Preserve the native glyph layout for more complex bases. */
export function indexWidth(base: string, index: string, typography: WordPrintTypography, face?: Piece["face"]) {
  if (!/^[a-zA-Z]$/.test(base) || !/^\d{1,3}$/.test(index)) return;
  const letter = variableWidth(base, face ?? (/[A-Z]/.test(base) ? typography.capitalFace : undefined) ?? typography.variableFace, true, typography);
  const digits = face === "FS Math Type" && typography.numberFace === "Times New Roman" ? .5 * index.length
    : variableWidth(index, face === "fzletter" ? face : typography.numberFace, false, typography);
  if (letter && digits) return letter * (1 - subscriptInset(base)) + digits * typography.script;
}

/** A prime on a point name occupies an elevated script slot. The
 * sloping edge of A and the stem of L leave room for that slot. */
function primeWidth(base: string, prime: string, typography: WordPrintTypography, face?: Piece["face"]) {
  if (!/^[A-Z]$/.test(base) || !/^[′″]$/.test(prime)) return;
  const letter = variableWidth(base, face ?? typography.capitalFace ?? typography.variableFace, true, typography);
  if (!letter) return;
  const inset = base === "A" ? -.1 : base === "L" ? -.125 : base === "C" ? .06 : 0;
  return letter + inset + (prime === "′" ? .48 : .71) * typography.script;
}

export function sizePrintedIndex(span: HTMLElement, typography: WordPrintTypography, face?: Piece["face"]) {
  const script = span.firstElementChild?.firstElementChild;
  if (!script || script.nextElementSibling || script.childElementCount !== 2 || script.querySelector("mtable, mfrac, msqrt, msub, msup")) return;
  const base = script.firstElementChild!, index = script.lastElementChild!.textContent ?? "";
  const name = base.textContent ?? "";
  const localFace = base.querySelector("mi")?.getAttribute("data-ee-face") as Piece["face"] | null;
  const width = script.localName === "msub" && !script.querySelector("mo") ? indexWidth(name, index, typography, face)
    : script.localName === "msup" ? primeWidth(name, index, typography, localFace ?? face) : undefined;
  if (!width) return;
  span.dataset.eeIndex = "";
  Object.assign(span.style, { display: "inline-block", width: width + "em", lineHeight: "1", textIndent: "0" });
}

/** Retain line-break rules by adjusting inline advances instead of
 * introducing atomic boxes around closing punctuation. Center the ink
 * within the occupied space, leaving at least 1/12 em on either side. */
export function sizePrintCharacters(flow: HTMLElement) {
  // Keep the center of a numbered label fixed. Compress only labels
  // wider than the space between the frame and the start of the text.
  const labels = Array.from(flow.querySelectorAll<HTMLElement>("[data-ee-label-width]"), label =>
    ({ label, scale: Number(label.dataset.eeLabelWidth) / label.getBoundingClientRect().width }));
  for (const { label, scale } of labels) {
    if (scale > 0 && scale < 1) label.style.transform = `translateX(-50%) scaleX(${scale})`;
  }
  const marks = flow.querySelectorAll<HTMLElement>("[data-ee-punctuation], [data-ee-advance], [data-ee-bearing]");
  const symbols = flow.querySelectorAll<HTMLElement>("span[data-ee-sign]");
  if (!marks.length && !symbols.length) return;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return;
  if (symbols.length) {
    // The mathematical face supplies a full minus at the ASCII hyphen
    // position. Prefer its own signs when the font is available.
    ctx.font = '1000px "PM Extra", serif';
    if (ctx.measureText("-").width > 650) for (const symbol of symbols) delete symbol.dataset.eeSign;
  }
  const metrics = new Map<string, TextMetrics>();
  const positions: [HTMLElement, number, number][] = [];
  const bearings: [HTMLElement, number, number][] = [];
  for (const mark of marks) {
    const style = getComputedStyle(mark);
    const font = style.fontStyle + " " + style.fontWeight + " 1000px " + style.fontFamily;
    const text = mark.textContent ?? "";
    const key = font + "\n" + text;
    let box = metrics.get(key);
    if (!box) {
      ctx.font = font;
      box = ctx.measureText(text);
      metrics.set(key, box);
    }
    // At a change of character class the adjacent glyphs can share
    // part of the italic overhang. A fence or a box needs more room.
    if (mark.dataset.eeBearing !== undefined) {
      const left = Math.max(0, box.actualBoundingBoxLeft / 1000 * Number(mark.dataset.eeBearing));
      const right = mark.hasAttribute("data-ee-before-equation") ? Math.max(0, (box.actualBoundingBoxRight - box.width) / 1000) : 0;
      if ((left || right) && left < .5 && right < .5) bearings.push([mark, left, right]);
      if (!mark.dataset.eeAdvance) continue;
    }
    if (mark.dataset.eeAdvance && box.width && text.length) {
      // Keep the Unicode line-breaking class of letters and parentheses.
      // An inline-block would permit a break just before a closing comma
      // or directly after an opening parenthesis.
      const tracking = (Number(mark.dataset.eeAdvance) - box.width / 1000) / text.length;
      positions.push([mark, tracking, tracking / 2]);
      continue;
    }
    // Western quotes already narrower than half an em retain their
    // natural advance, even when the CJK minimum is larger.
    if (box.width < 500) continue;
    const ink = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
    // Some FangSong substitutes use wider double angle brackets. Keep
    // the original side bearings in the line advance, centering the
    // actual outline without letting adjacent glyphs overlap.
    const narrow = /^[《》]$/.test(text) && /仿宋|FangSong/i.test(style.fontFamily);
    const nominal = narrow ? Math.min(ink, text === "《" ? 359 : 367) : ink;
    const width = Math.max(Number(mark.dataset.eePunctuation) * 1000, ink, nominal + 1000 / 6);
    if (!(ink > 0 && width <= box.width)) continue;
    const left = ((width - ink) / 2 + box.actualBoundingBoxLeft) / 1000;
    const hang = Number(mark.dataset.eeHang ?? 0);
    if (mark.dataset.eeSoftHang) mark.style.setProperty("--ee-hang", width * hang / 1000 + "em");
    positions.push([mark, (width * (1 - hang) - box.width) / 1000, left]);
  }
  for (const [mark, left, right] of bearings) {
    if (left) mark.style.paddingLeft = left + "em";
    if (right) mark.style.marginRight = right + "em";
  }
  for (const [mark, tracking, left] of positions) {
    mark.style.letterSpacing = tracking + "em";
    mark.style.position = "relative";
    mark.style.left = left + "em";
  }
}

/** A scalable fence reserves half the inner gap on each side of its
 * glyph. Its width grows more slowly than its height, up to three em.
 * Plain parentheses in a text run use the regular text advance. */
export function fenceWidth(text: string, height: number) {
  const base = /^[()]$/.test(text) ? .44 : /^[\[\]⌈⌊⌉⌋]$/.test(text) ? .4 : /^[{}]$/.test(text) ? .47
    : text === "|" ? .2 : text === "‖" ? .46 : undefined;
  if (base && height > 0) return .1 + base * Math.min(1, .7 + Math.max(1.1, height) / 10);
}

/** Match substituted variables in an equation with the advances of
 * the same letters in running text. The script owns the last bearing. */
function sizePrintedVariables(flow: HTMLElement, typography?: WordPrintTypography) {
  const marks: [MathMLElement, number, number][] = [];
  for (const token of flow.querySelectorAll<MathMLElement>('math mi[data-ee-face="FS Math Type"], math mi[data-ee-face="fzletter"]')) {
    const letter = token.textContent ?? "";
    if (!/^[A-Za-z]$/.test(letter) || token.closest("[data-ee-index], mtable")) continue;
    const compact = token.dataset.eeFace === "fzletter";
    if (compact && (typography?.variableFace === "Times New Roman" || token.closest("mfrac, msub, msup, msubsup"))) continue;
    const width = variableWidth(letter, compact ? "fzletter" : "FS Math Type", true, typography);
    if (!width) continue;
    const delta = width - token.getBoundingClientRect().width / parseFloat(getComputedStyle(token).fontSize);
    const edge = compact || token.nextElementSibling || token.parentElement?.parentElement?.localName === "msub" ? 0 : capitalOverhang(letter);
    // MathML splits a name across adjacent identifiers. Retain the
    // same pair adjustment as an uninterrupted run of letters.
    const next = token.nextElementSibling;
    const kern = !compact && next?.matches('mi[data-ee-face="FS Math Type"]')
      ? capitalKern(letter + next.textContent, true) : 0;
    if (Math.abs(delta) < .3) marks.push([token, delta - kern, edge]);
  }
  // Geometry prefixes have a narrower advance than the full-width
  // CJK substitutes often selected inside a subscript. Adjust their
  // ink together with the advance so it stays clear of the next name.
  const symbols: [MathMLElement, number, number][] = [];
  for (const op of flow.querySelectorAll<MathMLElement>("math mrow > mo")) {
    const text = op.textContent ?? "";
    if (!/^[△∠]$/.test(text)) continue;
    const width = advance.get(text)!;
    const actual = op.getBoundingClientRect().width / parseFloat(getComputedStyle(op).fontSize);
    if (actual > width && actual < width * 1.5) symbols.push([op, width - actual, width / actual]);
  }
  for (const [op, delta, scale] of symbols) {
    op.style.letterSpacing = delta + "em";
    op.style.transformOrigin = "left";
    op.style.transform = `scaleX(${scale})`;
  }
  for (const [token, delta, edge] of marks) {
    token.style.letterSpacing = delta + "em";
    if (edge) token.style.paddingRight = edge + "em";
  }
}

/** Use the same cell width inside equations as in a text run. This
 * includes Greek, upright functions and nested indices. Apply font
 * changes before reading any of the advances to avoid per-letter reflow. */
function sizeCjkAlphabet(flow: HTMLElement) {
  const tokens = Array.from(flow.querySelectorAll<MathMLElement>('math mi[data-ee-face="fzletter"], math mn[data-ee-face="fzletter"]'))
    .filter(token => /^[a-zA-Zα-ω0-9]+$/.test(token.textContent ?? ""));
  for (const token of tokens) {
    Object.assign(token.style, { fontFamily: '"fzletter", "Times New Roman", serif', textTransform: "none",
      fontStyle: token.localName === "mi" && !token.hasAttribute("mathvariant") ? "italic" : "normal" });
  }
  const shifts = tokens.map(token => {
    const text = token.textContent!;
    const width = token.getBoundingClientRect().width / parseFloat(getComputedStyle(token).fontSize);
    const advance = (text.length + (text.match(/[α-ω]/g)?.length ?? 0)) / 2;
    return (advance - width) / text.length;
  });
  tokens.forEach((token, i) => {
    const delta = shifts[i];
    if (!Number.isFinite(delta)) return;
    token.style.letterSpacing = delta + "em";
    if (delta > .1) Object.assign(token.style, { position: "relative", left: delta / 2 + "em" });
    // Uppercase italic ink can overhang a half-width cell. Leave room
    // at a closing delimiter or prime, keeping consecutive cells tight.
    const letter = token.textContent!;
    if (token.nextElementSibling || !/^[A-Z]$/.test(letter)) return;
    const row = token.parentElement, script = row?.parentElement;
    const prime = script?.localName === "msup" && script.lastElementChild?.textContent === "′";
    if (prime || row?.nextElementSibling?.hasAttribute("fence")) {
      const bearing = letter === "A" ? 0 : /[MNCPQ]/.test(letter) ? fenceBearing(letter) : .1;
      if (bearing) token.style.paddingRight = bearing + "em";
    }
  });
}

/** A single mi normally switches to a mathematical Unicode alphabet.
 * For a document using a Roman face it is an ordinary italic letter.
 * A local face override inside a fraction or an index takes precedence. */
function sizeRomanVariables(flow: HTMLElement) {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return;
  ctx.font = 'italic 1000px "Times New Roman"';
  const letters = new Map<string, TextMetrics>();
  for (const token of flow.querySelectorAll<MathMLElement>("math mrow mi:not([mathvariant])")) {
    const name = token.dataset.eeFace, text = token.textContent ?? "";
    if ((name && name !== "Times New Roman") || !/^[a-zA-Zα-ω]$/.test(text)) continue;
    Object.assign(token.style, { fontFamily: '"Times New Roman", serif', fontStyle: text === "π" ? "normal" : "italic", textTransform: "none" });
    if (/^[α-ω]$/.test(text)) continue;
    let box = letters.get(text);
    if (!box) {
      box = ctx.measureText(text);
      letters.set(text, box);
    }
    // Keep the full left edge at the start of a box. A variable after
    // an operator or upright name and an index in a separated list
    // share the side bearing with the adjacent separator.
    const previous = token.previousElementSibling;
    const boundary = previous?.localName === "mo" || previous?.hasAttribute("mathvariant");
    if ((!previous || boundary) && box.actualBoundingBoxLeft > 0) {
      const share = boundary || token.closest("[data-ee-closing] msub");
      token.style.paddingLeft = box.actualBoundingBoxLeft / (share ? 2000 : 1000) + "em";
    }
    if (!token.nextElementSibling && token.parentElement?.parentElement?.localName !== "msub" && box.actualBoundingBoxRight > box.width) {
      token.style.paddingRight = (box.actualBoundingBoxRight - box.width) / 1000 + "em";
    }
  }
}

/** Place a script against the ink of its base. A superscript after
 * a complete pair of fences fits closer than one after a square edge. */
function scriptInset(node: MathMLElement, em: number) {
  const base = node.firstElementChild;
  if (!base) return 0;
  if (node.localName === "msub") return subscriptInset(base.textContent ?? "") * base.getBoundingClientRect().width;
  if (node.localName !== "msup") return 0;
  const first = base.querySelector(":scope > mrow:only-child > mo[fence]:first-child");
  if (!first || !base.querySelector(":scope > mrow:only-child > mo[fence]:last-child")) return 0;
  return em * (/[({⟨]/.test(first.textContent ?? "") ? .1 : .05);
}

/** Chromium may fall back to a narrow text face inside MathML. Center
 * infix signs and fences in their print advances before measuring the
 * lines and option columns. Leave the vertical stretch to MathML. */
export function sizeMathOperators(flow: HTMLElement, typography?: WordPrintTypography) {
  const gaps: [Element, string, string][] = [];
  const minuses: [MathMLElement, number][] = [];
  const digits: [MathMLElement, number][] = [];
  const radicals: [MathMLElement, number][] = [];
  const indices: [MathMLElement, number][] = [];
  const scripts: [MathMLElement, number, number][] = [];
  sizePrintedVariables(flow, typography);
  if (typography?.variableFace === "Times New Roman") {
    sizeCjkAlphabet(flow);
    sizeRomanVariables(flow);
  }
  if (typography && typography.variableFace !== "fzletter") {
    for (const prime of flow.querySelectorAll<MathMLElement>("msup > :last-child mo")) {
      // Adjacent strokes form a single double or triple prime.
      if (/^[′″]$/.test(prime.textContent ?? "") && !prime.closest("[data-ee-index]") &&
          !/^[′″]$/.test(prime.nextElementSibling?.textContent ?? "")) prime.style.paddingRight = ".18em";
    }
    // Use the actual right edge of the index. Depending on the fallback
    // font, MathML can append a fixed space after every script.
    for (const node of flow.querySelectorAll<MathMLElement>("msup, msub, msubsup")) {
      if (node.closest("[data-ee-index]")) continue;
      // A whole parenthesized expression can contain fixed-cell
      // letters. Its script sits against the closing fence.
      const direct = node.parentElement?.localName === "math" && !node.firstElementChild?.querySelector("mo[fence]") &&
        node.querySelector("[data-ee-face=fzletter]");
      const letter = node.firstElementChild?.textContent ?? "";
      if (direct && (node.localName !== "msup" || !/^[A-Za-z]$/.test(letter))) continue;
      const right = Math.max(...Array.from(node.children, child => child.getBoundingClientRect().right));
      const extra = node.getBoundingClientRect().right - right;
      const em = parseFloat(getComputedStyle(node).fontSize);
      // An elevated digit must clear the italic overhang, including
      // when its base uses a half-width CJK cell.
      const inset = direct ? -em * (/[A-Z]/.test(letter) ? .14 : .1) : scriptInset(node, em);
      if ((extra + inset > 0 || direct) && extra < .35 * em) scripts.push([node, extra, inset]);
    }
  }
  for (const math of flow.querySelectorAll<MathMLElement>("[data-ee-index] > math")) {
    const scale = math.parentElement!.getBoundingClientRect().width / math.getBoundingClientRect().width;
    if (scale > 0 && scale < 1) indices.push([math, scale]);
  }
  // A radical uses half an em plus one fifth of the height for the
  // hook and a twentieth of an em at each end. Some fallback glyphs
  // occupy just half an em, even on tall expressions.
  for (const root of flow.querySelectorAll<MathMLElement>("math msqrt")) {
    if (root.childElementCount !== 1) continue;
    const em = parseFloat(getComputedStyle(root).fontSize);
    const box = root.getBoundingClientRect(), content = root.firstElementChild!.getBoundingClientRect();
    const extent = Math.max(em, box.height);
    const extra = .6 * em + extent / 5 - (box.width - content.width);
    if (content.width > 0 && extra > 0 && extra < em) radicals.push([root, extra / em]);
  }
  if (typography?.numberFace) {
    for (const token of flow.querySelectorAll<MathMLElement>("math mrow > mn")) {
      const text = token.textContent ?? "";
      const width = variableWidth(text, typography.numberFace, false);
      if (!width || !/^\d+$/.test(text) || token.closest("mfrac, msub, msup, msubsup, mtable")) continue;
      const em = parseFloat(getComputedStyle(token).fontSize);
      const advance = token.getBoundingClientRect().width / em;
      if (advance > 0 && Math.abs(advance - width) < .25 * text.length) digits.push([token, (width - advance) / text.length]);
    }
  }
  const signsToFit: [MathMLElement, string, string][] = [];
  for (const op of flow.querySelectorAll<MathMLElement>("math mrow > mo")) {
    const fence = op.getAttribute("fence") === "true";
    const text = op.textContent ?? "";
    if (typography && (text === "≤" || text === "≥")) {
      const rect = op.getBoundingClientRect(), em = parseFloat(getComputedStyle(op).fontSize);
      if (rect.width && rect.height && em) signsToFit.push([op, signs.get(text)!,
        `scale(${Math.min(1.5, .77 * em / rect.width)}, ${Math.min(1.5, .7 * em / rect.height)})`]);
    } else if (typography && /^[′″]$/.test(text) && op.matches(":is(msup, msubsup) > mrow:last-child > mo")) {
      // Text fonts may already raise and shrink a prime. Within an
      // actual superscript its ink should occupy half the script size.
      const height = op.getBoundingClientRect().height;
      const scale = .5 * parseFloat(getComputedStyle(op).fontSize) / height;
      if (height && scale > 1.1 && scale < 2.8) signsToFit.push([op, "prime", `scale(1.3, ${scale})`]);
    }
    const left = op.getAttribute("lspace");
    // A prefix sign still occupies a full mathematical glyph. Only
    // the space separating two operands disappears in a unary term.
    // Intervals inside a single parenthesis template can contain
    // ordinary, non-stretching square brackets between the endpoints.
    const fixed = !fence && /^[\[\]{}]$/.test(text);
    if (!fixed && !fence && (op.hasAttribute("stretchy") || (left !== ".09em" && !/^[+±∞−-]$/.test(text)))) continue;
    const em = parseFloat(getComputedStyle(op).fontSize);
    const box = op.getBoundingClientRect();
    // A fallback mo can report the same height for all delimiters,
    // including a pair enclosing stacked numerator and denominator.
    let width = fixed && text === "[" ? .426 : fixed && text === "]" ? .443 : advance.get(text);
    if (fence) {
      const row = op.parentElement!;
      const height = Math.max(box.height, row.getBoundingClientRect().height) / em;
      width = fenceWidth(text, height > 1.4 ? Math.max(1.9, height) : height);
    }
    const actual = box.width / em;
    // A text fallback can draw an ASCII minus as a short hyphen.
    // Expand only its ink, after measuring the unscaled advance.
    if (text === "-" && actual > 0 && actual < .5 && !op.closest("[data-ee-shaft]")) {
      minuses.push([op, Math.min(2.1, .72 / actual)]);
    }
    if (width && actual > 0 && actual < width) {
      const extra = (width - actual) / 2;
      const pad = (fixed || fence || left === "0" ? 0 : .09) + extra + "em";
      gaps.push([op, pad, op.getAttribute("rspace") === "0" ? extra + "em" : pad]);
    }
  }
  for (const [op, sign, scale] of signsToFit) {
    op.dataset.eeSign = sign;
    op.style.setProperty("--ee-ink-scale", scale);
  }
  for (const [op, left, right] of gaps) {
    op.setAttribute("lspace", left);
    op.setAttribute("rspace", right);
  }
  for (const [op, scale] of minuses) op.style.transform = `translateY(-.05em) scaleX(${scale})`;
  for (const [token, delta] of digits) token.style.letterSpacing = delta + "em";
  for (const [math, scale] of indices) {
    math.style.transformOrigin = "left";
    math.style.transform = `scaleX(${scale})`;
  }
  for (const [node, extra, inset] of scripts) {
    node.style.marginRight = -(extra + inset) + "px";
    if (inset && node.lastElementChild) Object.assign((node.lastElementChild as MathMLElement).style,
      { position: "relative", left: -inset + "px" });
  }
  for (const [root, extra] of radicals) {
    const right = Math.min(.05, extra / 2);
    root.style.paddingInline = (extra - right) + "em " + right + "em";
  }
}

/** Matrix cells align on the first comparison or on the decimal
 * point, including when one side of the expression contains fractions. */
export function sizeMatrices(flow: HTMLElement) {
  const matrices = flow.querySelectorAll<MathMLElement>("mtable[data-ee-equal], mtable[data-ee-inner], mtable:has(> mtr > mtd[data-ee-align])");
  for (const table of Array.from(matrices).reverse()) {
    const equal = Number(table.dataset.eeEqual);
    const rows = Array.from(table.children, row => Array.from(row.querySelectorAll<MathMLElement>(":scope > mtd")));
    const cells = rows.flat();
    const inner = table.hasAttribute("data-ee-inner");
    if (inner && table.dataset.eeHorizontal !== undefined) {
      const gap = Math.max(0, Number(table.dataset.eeHorizontal) * paperScale);
      const minimum = table.getBoundingClientRect().height + gap * 5;
      const pads = cells.map(cell => Math.max(gap, minimum - (cell.firstElementChild?.getBoundingClientRect().width ?? 0)) / 2);
      cells.forEach((cell, i) => {
        if (i) cell.style.paddingLeft = pads[i] + "px";
        if (i + 1 < cells.length) cell.style.paddingRight = pads[i] + "px";
      });
      continue;
    }
    const width = equal & 4 ? Math.max(...cells.map(cell => cell.getBoundingClientRect().width)) : 0;
    const height = equal & 8 ? Math.max(...cells.map(cell => cell.getBoundingClientRect().height)) : 0;
    for (let j = 0; j < (rows[0]?.length ?? 0); j++) {
      const column = rows.map(row => row[j]).filter(cell => cell?.dataset.eeAlign);
      if (!column.length) continue;
      const positions = column.map(cell => {
        const content = cell.firstElementChild;
        if (!content) return { offset: 0, width: 0 };
        const items = Array.from(content.children);
        const index = alignmentMark(items.map(token => token.localName === "mo" || token.localName === "mn"
          ? token.textContent : null), cell.dataset.eeAlign === "4");
        const bounds = content.getBoundingClientRect();
        return { offset: index < 0 ? 0 : items[index].getBoundingClientRect().left - bounds.left, width: bounds.width };
      });
      const tail = Math.max(0, ...positions.map(p => p.offset > 0 ? p.width - p.offset : 0));
      const left = Math.max(...positions.map(p => inner && p.offset <= 0 ? p.width - tail : p.offset));
      column.forEach((cell, i) => {
        cell.style.textAlign = "left";
        const shift = inner && positions[i].offset <= 0 ? 0 : left - positions[i].offset;
        cell.style.paddingLeft = (parseFloat(getComputedStyle(cell).paddingLeft) + shift) + "px";
      });
    }
    for (const cell of cells) {
      if (width || height) cell.style.boxSizing = "border-box";
      if (width) cell.style.width = width + "px";
      if (height) cell.style.height = height + "px";
    }
  }
}

/** Math spacing is contextual across direct formatting boundaries.
 * Work with the editable inline indices even when a superscript has
 * moved a base character from a text run into a MathML expression. */
export function composeMath(inlines: WordInline[], runs: WordPrintMathRun[], typography?: WordPrintTypography,
  print?: WordParagraph["print"], options?: number[]) {
  const spacing = print?.spacing ?? 0xe4;
  const fields = new Set(print?.choices?.fields.map(field => field.inline));
  const labels = new Set(options);
  const pieces = new Map<number, Piece[]>();
  let previous: Piece | undefined, binary = false, cursor = 0;
  let equationGap = 0, afterLabel = false;
  function closeLine() {
    if (!typography || !previous || previous.math || print?.choices || !proseTokens.test(previous.text) ||
        previous.text.length !== 1 || previous.text === "\t") return;
    // Final punctuation is measured separately when fitting the line.
    // In mixed mode only a sentence-ending mark can hang half its width.
    if (spacing & 8) previous.hanging = 1;
    else if (typography.punctuation !== "mixed" || sentenceEnd.test(previous.text)) previous.hanging = .5;
  }
  function append(list: Piece[], text: string, run?: WordPrintMathRun) {
    if (!text) return;
    const math = !!run;
    const piece: Piece = { text, math, face: run?.face, blank: run?.blank };
    const left = previous?.text.at(-1) ?? "";
    // A three-per-em space is a mathematical separator. Ordinary
    // spaces and tabs carry their own complete advance.
    if (text === "\u2004" && (spacing & 0x80)) {
      piece.before = equationGap || gap;
      piece.after = gap;
    }
    // Ellipses carry their own spacing next to operators and separators.
    const listDots = (text === "⋯" && mathOperator(left)) || (left === "⋯" && mathOperator(text));
    const comparison = math && previous?.math && text === "=" && (left === "<" || left === ">");
    const adjacent = !!left && !listDots && !comparison && text !== "∶" && !/\s/.test(left + text[0]);
    if (adjacent && previous && !math && !previous.math) {
      const latin = han.test(left) ? text[0] : han.test(text[0]) ? left : "";
      const flag = /\d/.test(latin) ? 0x20 : /[a-z]/i.test(latin) ? 0x40 : 0;
      if (spacing & flag) previous.after = gap;
    }
    const sign = math && /^[+−±-]$/.test(text);
    const unary = sign && (!adjacent || !previous?.math || binary || /[([{,;]/.test(left));
    if (unary) piece.unary = true;
    const op = math && mathOperator(text) && !unary;
    // When an upright closing quote precedes a formula separator,
    // its right-hand space belongs to the quote.
    if (previous && !previous.math && /^[”’]$/.test(left) && math && /^[,;]$/.test(text) && typography?.punctuation === "mixed") {
      previous.punctuation = 1;
    }
    // A change between Han text and a math run has its own separation.
    // Compact operators affect pairs within the run. Embedded boxes
    // instead supply an explicit gap based on their template.
    const boundary = previous && previous.math !== math && previous.text !== "\ufffc" &&
      (han.test(left) || han.test(text[0]));
    if (adjacent && previous && (piece.blank || previous.blank)) {
      if (spacing & 0x80 && math && previous.math && !(piece.blank && previous.blank)) piece.before = equationGap || gap;
    } else if (adjacent && previous && !/[([{]/.test(left) && !/^[)\]},;:]/.test(text) && (boundary || (spacing & 0x80))) {
      // Keep separation between scripts without indenting a new row.
      if (math && !previous.math && (han.test(left) || /[.,;:!?“”‘’】]/.test(left))) previous.after = gap;
      else if (math && ((binary && !unary) || op || han.test(left) || punctuation.test(left))) {
        // The advance of a math operator contributes to fitting the
        // current line, even if the next operand starts a new line.
        if (previous.face && (op || (binary && !unary && !/[,;:]/.test(left)))) previous.after = gap;
        else piece.before = equationGap || gap;
      } else if (previous.math && !math && han.test(text[0])) {
        const label = previous.face === "Times New Roman" && typography?.variableFace === previous.face && /^[A-Z]+$/.test(previous.text);
        if (label) previous.after = gap;
        else piece.before = equationGap || gap;
      }
    }
    // The italic end of a fixed-width variable needs its right bearing
    // before a compressed CJK punctuation mark.
    if (previous?.rightBearing && !math && punctuation.test(text)) {
      previous.after = Math.max(previous.after ?? 0, previous.rightBearing);
    }
    if (previous && !math && cjkAlphabet(previous.face, typography) && /[a-z]/.test(left) && punctuation.test(text)) {
      previous.after = fenceBearing(left);
    }
    if (run) {
      // Within mathematics these delimiters have operator spacing.
      // A separator immediately after prose stays flush with the word.
      const textComma = run.face === "FS Math Type" && text === ",";
      if (!textComma && adjacent && previous?.math && /^[,;:]$/.test(text) && (spacing & 0x80)) {
        piece.before = equationGap || gap;
      }
      const inline = inlines[run.inline];
      const italic = inline.kind === "text" && !!inline.style.italic;
      if (italic && run.face === "FS Math Type") piece.rightBearing = italicBearing(text.at(-1)!);
      if (italic && run.face === "Times New Roman" && /^[A-Za-z]/.test(text) && left && !/[A-Za-z]/.test(left)) {
        piece.leftBearing = /[({\[]/.test(left) ? 1 : .5;
      }
      piece.width = textComma ? (italic ? .232 : .323) : advance.get(text) ?? variableWidth(text, run.face, italic, typography);
      if (previous && cjkAlphabet(previous.face, typography) && /[A-Za-z]/.test(left)) {
        if (text === "(") previous.after = fenceBearing(left);
        else if (text === ")") previous.after = left === "y" ? .12 : /[a-z]/.test(left) ? .06 : .14;
      }
    } else if (typography && text !== "\t" && text !== "\u2004" && text.length === 1 && proseTokens.test(text)) {
      const mode = typography.punctuation;
      if (mode === "mixed" && previous && !previous.math && sentenceEnd.test(left) && /^[。．？！）］｝〉》」』】〕〗〞”’]$/.test(text)) {
        // Keep the closing mark on the same line. A collapsible
        // hanging space here would allow a break inside the pair.
        previous.softHang = undefined;
        previous.punctuation = typography.minimumWidth;
      }
      if (sentenceEnd.test(text) || (mode !== "mixed" && punctuation.test(text))) {
        piece.softHang = spacing & 8 ? 1 : .5;
      }
      if (mode === "center") piece.punctuation = 1;
      else if (mode === "compact" || (mode === "mixed" && !sentenceEnd.test(text))) piece.punctuation = typography.minimumWidth;
      // A CJK-only style owns the quotation mark even when a platform
      // would render it with a narrow Latin fallback.
      if (print?.font?.font && !print.font.latinFont && /^[“”‘’]$/.test(text)) piece.width = piece.punctuation;
    } else if (!math && punctuation.test(text)) piece.after = -.5;
    list.push(piece);
    previous = piece;
    equationGap = 0;
    // A sign after an angular unit keeps its leading gap but sits
    // flush with its operand. A relation still takes both gaps.
    // An option label is a preceding object. The sign after it has
    // no left space, but still separates from the following operand.
    binary = afterLabel && sign || op && !(sign && /[°′″]/.test(left));
    afterLabel = false;
  }
  for (const [index, inline] of inlines.entries()) {
    while (cursor < runs.length && runs[cursor].inline < index) cursor++;
    if (inline.kind !== "text" || inline.printGlyph) {
      // A full-width shaft includes its own gap. Nested arrows do
      // not change the spacing of their enclosing formula.
      if (inline.kind === "math" && !/^<math[^>]*><mpadded data-ee-sign=/.test(inline.mathml)) {
        equationGap = /^<math[^>]*><m(?:sup|sub|subsup)>/.test(inline.mathml) ? .15 : gap;
        const left = previous?.text.at(-1) ?? "";
        if (previous?.math && equationGap === gap && /[A-Za-z]/.test(left)) {
          if (cjkAlphabet(previous.face, typography) && inline.mathml?.includes("fence=")) previous.after = fenceBearing(left);
          else if (previous.face === "Times New Roman") previous.beforeEquation = true;
          else if (previous.face === "FS Math Type" && /[A-Z]/.test(left)) {
            previous.after = capitalOverhang(left);
          }
        }
        // A stand-alone answer already includes its own padding.
        // When it is an operand, both sides keep the equation spacing.
        const field = inline.printBlank && !binary ? inline.printBlank : undefined;
        if ((spacing & 0x80) && previous && !field && (binary || previous.blank || han.test(left) || punctuation.test(left) || /[】”’]/.test(left) ||
            (!previous.math && /^[,;:!?]$/.test(previous.text)))) previous.after = gap;
        previous = { text: "\ufffc", math: true, blank: field };
      } else { previous = undefined; equationGap = 0; }
      binary = false;
      afterLabel = false;
      continue;
    }
    const font = inline.style.font ?? print?.font?.font;
    const latin = inline.style.latinFont ?? print?.font?.latinFont;
    const parts: Piece[] = [];
    let offset = 0;
    function prose(value: string) {
      // A native answer slot owns its parentheses and internal spacing.
      if (!parts.length && fields.has(index) && value.startsWith("（")) {
        const end = value.indexOf("）") + 1;
        append(parts, value.slice(0, end));
        value = value.slice(end);
      }
      // The editable label includes a separator between choices. In
      // print it owns its spacing, even when a formula follows directly.
      if (!parts.length && labels.has(index)) {
        const label = /^　?[A-Z]．/.exec(value)?.[0];
        if (label) {
          parts.push({ text: label, math: false });
          previous = undefined; binary = false; equationGap = 0; afterLabel = true;
          value = value.slice(label.length);
        }
      }
      // A period and a following space can continue a numbered
      // prefix even when only the digits are marked as mathematical.
      if (value.startsWith(". ") && previous?.face === "FS Math Type" && /\d$/.test(previous.text)) {
        append(parts, ". ");
        parts[parts.length - 1].width = .323 + .385;
        value = value.slice(2);
      }
      // Digits and Latin letters follow independent CJK spacing rules.
      // Repeated spaces used to indent a line occupy half-em cells.
      for (const token of value.split(proseTokens)) {
        if (token.startsWith("\n")) closeLine();
        for (const text of token.split(mixedTokens)) {
          if (!text) continue;
          append(parts, text);
          const part = parts[parts.length - 1];
          if (/^ {2,}$/.test(text)) {
            // Adjacent ordinary spaces use half-width cells even
            // in a paragraph with a separate Western alphabet.
            part.width = text.length * .5;
          }
          else if (!latin && font === "华文中宋") {
            if (/^\d+$/.test(text)) part.width = text.length * .619;
            else if (text === "~") part.width = .6;
          } else if (!latin && font && /^[ \d]+$/.test(text) && (/^(宋体|黑体|仿宋|楷体)$/.test(font) || legacyCjkFaces.has(font))) {
            part.width = text.length / 2;
          }
        }
      }
    }
    while (cursor < runs.length && runs[cursor].inline === index) {
      const run = runs[cursor++];
      prose(inline.text.slice(offset, run.start));
      let at = run.start;
      for (const text of inline.text.slice(run.start, run.end).split(mathTokens)) {
        // Space cells use the active face and can straddle two lines.
        // Measure them separately so they do not change a digit's width.
        if (run.face === "FS Math Type" && text.includes(" ")) {
          for (const token of text.split(/( +)/)) {
            append(parts, token, run);
            // A single separator between a number and a unit occupies
            // one math gap. Repeated spaces keep their full advances.
            if (token === " " && /[0-9]/.test(inline.text[at - 1] ?? "") && /[A-Za-z]/.test(inline.text[at + 1] ?? "")) {
              parts[parts.length - 1].width = gap;
            }
            at += token.length;
          }
        } else {
          append(parts, text, run);
          at += text.length;
        }
      }
      offset = run.end;
    }
    prose(inline.text.slice(offset));
    pieces.set(index, parts);
  }
  closeLine();
  // The side bearing of a terminal Han character can absorb subpixel
  // differences between a run of mathematical faces and the CJK font.
  // Keep the glyph advances intact, including on a wrapped final line.
  if (previous?.before && !previous.math && !previous.after && !print?.choices && /\p{Script=Han}$/u.test(previous.text)) {
    previous.terminalBearing = true;
  }
  return pieces;
}

/** An automatic caption compresses its punctuation independently of
 * the body typography, keeping a minimum advance of half an em. */
export function setCaptionText(marker: HTMLElement, text: string) {
  marker.replaceChildren();
  for (const part of text.split(proseTokens)) {
    if (!part) continue;
    if (!proseTokens.test(part)) { marker.append(part); continue; }
    const mark = marker.ownerDocument.createElement("span");
    mark.dataset.eePunctuation = ".5";
    mark.textContent = part;
    marker.append(mark);
  }
}

export function printPiece(piece: Piece, decorated = false): Node {
  const hang = piece.hanging ?? piece.softHang;
  if (!piece.math && !piece.before && !piece.after && !piece.width && piece.punctuation === undefined && !hang) return document.createTextNode(piece.text);
  const span = document.createElement("span");
  span.textContent = piece.text;
  if (piece.punctuation !== undefined) {
    span.dataset.eePunctuation = String(piece.punctuation);
    // Adjacent punctuation already has its own measured advance.
    // Avoid a second contextual trim by the browser's CJK shaper.
    span.style.setProperty("text-spacing-trim", "space-all");
  }
  if (hang) {
    span.dataset.eeHang = String(hang);
    span.style.letterSpacing = -hang + "em";
    if (!piece.hanging) {
      span.dataset.eeSoftHang = "true";
      span.style.setProperty("--ee-hang", hang + "em");
    }
  }
  if (piece.math) {
    // Numeric punctuation normally binds both digits. A mathematical
    // separator instead allows the next coordinate to start a line.
    if (piece.text === "," && piece.face === "PM Extra" && piece.before) span.append(document.createElement("wbr"));
    if (!piece.blank && (piece.unary || !mathOperator(piece.text)) && !/[\s()[\]{}⋯]/.test(piece.text)) span.dataset.eeOperand = "";
    span.style.fontFamily = (piece.face ? '"' + piece.face + '", ' : "") + '"Times New Roman", serif';
    // The paragraph strut already includes the mixed font metrics.
    span.style.lineHeight = "1";
  }
  if (piece.beforeEquation) {
    span.dataset.eeBeforeEquation = "";
    span.dataset.eeBearing = piece.before ? "0" : String(piece.leftBearing ?? .5);
  } else if (piece.leftBearing) span.dataset.eeBearing = String(piece.leftBearing);
  if (piece.before) span.style.marginLeft = piece.before + "em";
  if (piece.after && piece.after < 0) span.style.letterSpacing = piece.after + "em";
  else if (piece.after && !piece.math && !hang && /\p{Script=Han}$/u.test(piece.text)) {
    // A gap between an ideograph and a formula disappears when the
    // formula starts a new line. Reuse the collapsible printing space
    // so the gap is not counted as part of the word or selected text.
    span.dataset.eeSoftHang = "true";
    span.style.setProperty("--ee-hang", piece.after + "em");
  } else if (piece.after) span.style.marginRight = piece.after + "em";
  else if (piece.terminalBearing) {
    // A negative end margin is applied after the line break decision.
    // Apply the bearing only to the advance of the final character.
    const last = document.createElement("span");
    last.textContent = Array.from(piece.text).at(-1)!;
    last.style.letterSpacing = "-0.0625em";
    span.textContent = piece.text.slice(0, -last.textContent.length);
    span.append(last);
  }
  if (piece.blank) {
    ruleField(span, piece.blank, false);
  } else if (piece.width && (!piece.math || /^[{}(),;A-Za-z0-9.α-ω]+$/.test(piece.text) || /^ +$/.test(piece.text))) {
    span.dataset.eeAdvance = String(piece.punctuation ?? piece.width);
    if (/^ {2,}$/.test(piece.text)) {
      // Inline blocks interrupt underline and strike-through painting.
      // Keep ruled spaces in the decorating inline, even across rows.
      if (!piece.math && !decorated) {
        // One trailing separator can hang outside the justified line.
        // Preserve the remaining indent at the start of the next line.
        const rest = document.createElement("span");
        Object.assign(rest.style, { display: "inline-block", whiteSpace: "break-spaces", textIndent: "0", maxWidth: "100%" });
        rest.textContent = piece.text.slice(1);
        span.replaceChildren(" ", rest);
      } else span.style.whiteSpace = "break-spaces";
    }
  } else if (piece.width) {
    Object.assign(span.style, { display: "inline-block", textAlign: "center", textIndent: "0",
      width: piece.width + "em", whiteSpace: "pre" });
    const sign = piece.face === "PM Extra" && signs.get(piece.text);
    if (sign) span.dataset.eeSign = sign;
    else if (piece.text === "-") span.style.transform = "scaleX(2)";
    else if (piece.face === "PM Extra" && /^[∵∴∠⊥∈±×]$/.test(piece.text)) {
      span.style.fontFamily = '"PM Extra", STIXGeneral, "STIX Two Math", "Cambria Math", math';
    }
  }
  return span;
}
