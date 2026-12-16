import type { WordInline, WordPrintMathRun } from "../model";

interface Piece {
  text: string;
  math: boolean;
  face?: WordPrintMathRun["face"];
  blank?: WordPrintMathRun["blank"];
  before?: number;
  after?: number;
  width?: number;
}

// Approximate advances in em when a mathematical face is unavailable.
// Keep the original characters, including the short hyphen used for minus.
const advance = new Map(Object.entries({
  "=": .8, "+": .78, "-": .78, "−": .78, "×": .73, "÷": .78, "±": .78,
  ">": .87, "<": .87, "≥": .87, "≤": .85, "∵": .75, "∴": .75, "∠": .76, "△": .75,
  ",": .35, "(": .39, ")": .39, "°": .3, "′": .26, "″": .43
}));
const operators = "=+−±×÷<>≤≥≠≈≡≌∽∈∉⊥∥∪∩⋅∵∴→↔∀∃*,;:-";
const mathTokens = new RegExp("([\t∠△(){}\\[\\]°′″" + operators + "])");
const punctuation = /^[，、；：．]$/;
const han = /\p{Script=Han}/u;
const gap = .18;

export function mathOperator(text: string) {
  return text.length === 1 && operators.includes(text);
}

/** Math spacing is contextual across direct formatting boundaries.
 * Work with the editable inline indices even when a superscript has
 * moved a base character from a text run into a MathML expression. */
export function composeMath(inlines: WordInline[], runs: WordPrintMathRun[]) {
  const pieces = new Map<number, Piece[]>();
  let previous: Piece | undefined, binary = false, cursor = 0;
  let equationGap = 0;
  function append(list: Piece[], text: string, run?: WordPrintMathRun) {
    if (!text) return;
    const math = !!run;
    const piece: Piece = { text, math, face: run?.face, blank: run?.blank };
    const left = previous?.text.at(-1) ?? "";
    const adjacent = !!left && !/\s/.test(left + text[0]);
    const sign = math && /^[+−±-]$/.test(text);
    const unary = sign && (!adjacent || !previous?.math || binary || /[([{,;]/.test(left));
    const op = math && mathOperator(text) && !unary;
    if (adjacent && previous && !/[([{]/.test(left) && !/^[)\]}]/.test(text)) {
      if (math && (binary || op || han.test(left) || punctuation.test(left))) piece.before = equationGap || gap;
      else if (previous.math && !math && han.test(text[0])) piece.before = equationGap || gap;
    }
    if (math && text.length === 1) piece.width = advance.get(text);
    else if (!math && punctuation.test(text)) piece.after = -.5;
    list.push(piece);
    previous = piece;
    equationGap = 0;
    binary = op;
  }
  for (const [index, inline] of inlines.entries()) {
    while (cursor < runs.length && runs[cursor].inline < index) cursor++;
    if (inline.kind !== "text") {
      if (inline.kind === "math") {
        equationGap = /^<math[^>]*><m(?:sup|sub|subsup)>/.test(inline.mathml) ? .15 : gap;
        if (previous && (binary || han.test(previous.text.at(-1) ?? ""))) previous.after = gap;
        previous = { text: "\ufffc", math: true };
      } else { previous = undefined; equationGap = 0; }
      binary = false;
      continue;
    }
    const parts: Piece[] = [];
    let offset = 0;
    function prose(value: string) {
      // Keep the native choice label together for option layout.
      for (const text of value.split(/([\t，、；：]|(?<![A-Z])．)/)) append(parts, text);
    }
    while (cursor < runs.length && runs[cursor].inline === index) {
      const run = runs[cursor++];
      prose(inline.text.slice(offset, run.start));
      for (const text of inline.text.slice(run.start, run.end).split(mathTokens)) append(parts, text, run);
      offset = run.end;
    }
    prose(inline.text.slice(offset));
    pieces.set(index, parts);
  }
  return pieces;
}

export function printPiece(piece: Piece): Node {
  if (!piece.math && !piece.before && !piece.after) return document.createTextNode(piece.text);
  const span = document.createElement("span");
  span.textContent = piece.text;
  if (piece.math) {
    span.style.fontFamily = (piece.face ? '"' + piece.face + '", ' : "") + '"Times New Roman", serif';
    // The paragraph strut already includes the mixed font metrics.
    span.style.lineHeight = "1";
  }
  if (piece.before) span.style.marginLeft = piece.before + "em";
  if (piece.after && piece.after < 0) span.style.letterSpacing = piece.after + "em";
  else if (piece.after) span.style.marginRight = piece.after + "em";
  if (piece.blank) {
    // A blank is a ruled field. Underscore widths vary with the fallback font.
    Object.assign(span.style, { display: "inline-block", width: "3.1em", height: ".15em",
      verticalAlign: "-.15em", overflow: "hidden", color: "transparent", whiteSpace: "pre",
      borderBottom: ".05em solid " + (piece.blank.color ?? "black") });
  } else if (piece.width) {
    Object.assign(span.style, { display: "inline-block", textAlign: "center", textIndent: "0",
      width: piece.width + "em", whiteSpace: "pre" });
    if (piece.text === "-") span.style.transform = "scaleX(2)";
  }
  return span;
}
