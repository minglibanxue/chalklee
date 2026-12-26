import { chalkLeePageSize, chalkLeeTocLook, chalkLeeTocMargins, chalkLeeTocPages, type ChalkLeeAppearance, type ChalkLeeTocEntry, type ChalkLeeTocPart } from "@chalklee/format";
import { docxMathWidthEm, docxTextWidthEm } from "./docxMeasure";

/** How far an entry stands in, in its own size. */
const INDENT_EM = 2;
/** The words of an entry stop this far from the right edge, where its leader and page number stand. */
const PAGE_NUMBER_PT = 40;
/** What a box round the highest entries takes on both sides. */
const BOX_SIDES_PT = 17.5;
/** And over and under their words, the space between two boxes with it. */
const BOX_ENDS_PT = 9.5;
/** A second line stands closer to the first than the next entry does. */
const NEXT_LINE_PT = 18;

export type ChalkLeeContentsLine = { parts: ChalkLeeTocPart[]; heightPt: number };
/** An entry of the contents as it is laid out: its lines, the height they take, and the space over them. */
export type ChalkLeeContentsRow = ChalkLeeTocEntry & { lines: ChalkLeeContentsLine[]; heightPt: number; spaceBeforePt: number };

/**
 * The contents' pages, each entry on as many lines as its words need. The lines are broken here rather than by the
 * paper, so the pages the contents takes are known before it is drawn, and the screen, print and PDF agree on them.
 */
export function chalkLeeContentsPages(entries: ChalkLeeTocEntry[], appearance: Pick<ChalkLeeAppearance, "page" | "tableOfContents">): ChalkLeeContentsRow[][] {
  const style = appearance.tableOfContents?.style, look = chalkLeeTocLook(style), margins = chalkLeeTocMargins(appearance.page, style);
  const width = chalkLeePageSize(appearance.page).width - margins.left - margins.right - PAGE_NUMBER_PT;
  const rows = entries.map(entry => {
    const size = look.sizesPt[entry.depth] ?? look.sizesPt[2], bold = entry.depth === 0 && look.firstLevelBold;
    const number = entry.number ? docxTextWidthEm(entry.number, bold) + .4 : 0;
    const boxed = entry.depth === 0 && look.firstLevelLook === "box" ? BOX_SIDES_PT : 0;
    const lines = contentsLines(entry.parts, Math.max(8, (width - boxed) / size - (look.indent ? entry.depth * INDENT_EM : 0) - number), bold)
      .map((parts, index) => ({ parts, heightPt: Math.max(lineHeightPt(parts, index, look.rowHeightPt), boxed && !index ? size * 1.2 + BOX_ENDS_PT : 0) }));
    return { ...entry, lines, heightPt: lines.reduce((sum, line) => sum + line.heightPt, 0), spaceBeforePt: entry.depth === 0 ? look.groupSpacePt : 0 };
  });
  return chalkLeeTocPages(rows, appearance, row => row.heightPt, row => row.spaceBeforePt)
    .map(page => page.map((row, index) => index ? row : { ...row, spaceBeforePt: 0 }));
}

/** A formula with a fraction, a root over one or several rows needs more than a line of words. */
function lineHeightPt(parts: ChalkLeeTocPart[], index: number, rowPt: number): number {
  const formulas = parts.flatMap(part => "latex" in part ? [part.latex] : []);
  const rows = Math.max(0, ...formulas.map(latex => /\\begin\s*\{/.test(latex) ? latex.split("\\\\").length : 0));
  const tall = formulas.some(latex => /\\(?:[dtc]?frac|dfrac|sum|prod|int|lim|over(?:brace|set)|under(?:brace|set)|xrightarrow|xlongequal|ce)\b/.test(latex));
  return Math.max(index ? Math.min(NEXT_LINE_PT, rowPt) : rowPt, tall ? 30 : 0, rows > 1 ? rows * 17 + 6 : 0);
}

/** What does not start a line, and what does not end one. */
const CLOSING = /^[，。、；：？！）》〉」』】〕％%,.;:?!)\]}’”…—～·]$/u, OPENING = /^[（《〈「『【〔([{‘“]$/u;
/** Latin words and numbers stay whole. */
const WORD = /[A-Za-z0-9À-ɏͰ-ϿЀ-ӿ_'’.+\-/&%°]+|\s|./gu;

type Piece = { parts: ChalkLeeTocPart[]; width: number; space?: boolean };

function contentsLines(parts: ChalkLeeTocPart[], widthEm: number, bold: boolean): ChalkLeeTocPart[][] {
  // The estimates are for Word's faces: Latin letters can be wider in the paper's, and are in bold.
  const measured = (text: string, script: boolean) => [...text].reduce((sum, char) => sum + docxTextWidthEm(char) * (char > "~" ? 1 : bold ? 1.18 : 1.12), 0) * (script ? .7 : 1);
  const pieces: Piece[] = [];
  let opened = false;
  const add = (piece: Piece, closes = false, opens = false) => {
    const last = pieces.at(-1);
    if (last && (opened || closes) && !last.space && !piece.space) { last.parts.push(...piece.parts); last.width += piece.width; }
    else pieces.push(piece);
    opened = opens;
  };
  for (const part of parts) {
    if ("latex" in part) { add({ parts: [part], width: docxMathWidthEm(part.latex) }); continue; }
    for (const [text] of part.text.matchAll(WORD)) {
      const script = Boolean(part.script);
      // A word as long as the line breaks where it has to.
      const cuts = measured(text, script) > widthEm ? [...text] : [text];
      for (const cut of cuts) add({ parts: [{ ...part, text: cut }], width: measured(cut, script), ...(/^\s$/.test(cut) ? { space: true } : {}) },
        script || CLOSING.test(cut), OPENING.test(cut));
    }
  }
  const lines: Piece[][] = [[]];
  let used = 0;
  for (const piece of pieces) {
    if (used + piece.width > widthEm && used > 0 && !piece.space) { lines.push([]); used = 0; }
    if (piece.space && !lines.at(-1)!.length) continue;
    lines.at(-1)!.push(piece);
    used += piece.width;
  }
  return lines.map(line => joined(line.flatMap(piece => piece.parts)));
}

/** Words set alike and next to each other, as one. */
function joined(parts: ChalkLeeTocPart[]): ChalkLeeTocPart[] {
  const result: ChalkLeeTocPart[] = [];
  for (const part of parts) {
    const last = result.at(-1);
    if (last && "text" in last && "text" in part && last.script === part.script) last.text += part.text;
    else result.push({ ...part });
  }
  const last = result.at(-1);
  if (last && "text" in last) last.text = last.text.trimEnd();
  return result;
}
