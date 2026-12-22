/**
 * How a formula is typed in the line: what Space does, when a number written up, down or under a bar is done, and
 * which letters become symbols as they are typed. The rules read the field's atoms through the little they share,
 * so they hold for any field that keeps its formula as a tree of boxes.
 */

/** An atom of the formula being typed: a character, or a box such as a fraction holding branches of atoms. */
export interface MathTypingAtom {
  type: string;
  value?: string;
  mode?: string;
  parent?: MathTypingAtom;
  /** The branch of `parent` the atom is in: a named branch, or a cell as [row, column]. */
  parentBranch?: string | readonly [number, number];
  /** The atom before this one in its branch; a branch's first atom has none. */
  leftSibling?: MathTypingAtom;
  branch(name: string): readonly MathTypingAtom[] | undefined;
}

/**
 * Two slashes typed one after the other are the parallel sign, as AB//CD is written in plain text. The first slash
 * has begun a fraction; the second takes it back while its denominator is still empty. Returns that fraction.
 */
export function mathFractionToTakeBack(atom: MathTypingAtom, previousKey: string | null): MathTypingAtom | null {
  const owner = atom.parent;
  if (previousKey !== "/" || owner?.type !== "genfrac" || atom.parentBranch !== "below") return null;
  return (owner.branch("below") ?? []).every(item => item.type === "first" || item.type === "placeholder") ? owner : null;
}

/** Where Space takes the caret: on to the next box of the same structure, out past the structure, or out of the formula. */
export type MathSpaceStep =
  | { kind: "branch"; owner: MathTypingAtom; branch: string }
  | { kind: "cell"; cell: readonly MathTypingAtom[] }
  | { kind: "after"; owner: MathTypingAtom }
  | { kind: "leave"; afterNumber?: true };

/**
 * Space ends the box the caret is in. Brackets are characters to whoever types them, not boxes: Space passes over
 * them to the structure around. A fraction's numerator goes on to its denominator, an index to its radicand, a
 * subscript to a superscript written with it and a cell to the next one in its row, as a value to its condition;
 * any other box is left for what follows the structure. In no box at all, Space leaves the formula for the text.
 * A number that ends the formula, as in x², a₁ or ½, is done with Space as with anything else typed after it: Space
 * there leaves the formula at once (`afterNumber`), unless the writer took that box back (`held`).
 */
export function mathSpaceStep(atom: MathTypingAtom, held?: { owner: MathTypingAtom; branch: string } | null): MathSpaceStep {
  const number = mathNumberBoxEnding(atom, held);
  const superscriptNext = number?.branch === "subscript" && number.owner.branch("superscript");
  if (number && !superscriptNext && endsFormula(number.owner)) return { kind: "leave", afterNumber: true };
  let child = atom, owner = atom.parent;
  while (owner?.type === "leftright" && owner.parent) { child = owner; owner = owner.parent; }
  if (!owner?.parent) return { kind: "leave" };
  const branch = child.parentBranch;
  if (Array.isArray(branch) && isRows(owner)) {
    const [row, column] = branch as readonly [number, number];
    const next = column < owner.colCount - 1 ? owner.getCell(row, column + 1) : undefined;
    if (next) return { kind: "cell", cell: next };
  }
  if (typeof branch === "string") {
    const next = owner.type === "surd" && branch === "above" ? "body"
      : owner.type === "genfrac" && branch === "above" ? "below"
        : branch === "subscript" ? "superscript" : undefined;
    if (next && owner.branch(next)) return { kind: "branch", owner, branch: next };
  }
  return { kind: "after", owner };
}

/** The box a number is written in that ends with the number: an exponent, an index, a denominator or a radicand. */
function numberBox(owner: MathTypingAtom, branch: string) {
  return branch === "superscript" || branch === "subscript"
    || (owner.type === "genfrac" && branch === "below")
    || (owner.type === "surd" && branch === "body");
}

const NUMBER = /^[-\u2212]?\d+(?:\.\d+)?\.?$/;

/** Whether a typed character goes on with a number: a digit or its decimal point. */
const continuesNumber = (char: string) => /^[0-9.]$/.test(char);

/**
 * Where typing `char` leaves first: a number written up, down, under a bar or under a root is done once anything but
 * a digit or a decimal point follows it, as in x²+1, a₁b₁, ½x or √3x. Space still ends any box, and a box the
 * writer took back into (`held`) keeps what is typed in it.
 */
export function mathNumberBoxToLeave(atom: MathTypingAtom, char: string, held?: { owner: MathTypingAtom; branch: string } | null): { owner: MathTypingAtom; branch: string } | null {
  if (char.length !== 1 || continuesNumber(char) || /\s/.test(char)) return null;
  return mathNumberBoxEnding(atom, held);
}

/** A structure standing last in the formula, not in a box or brackets: nothing follows it but the text. */
function endsFormula(owner: MathTypingAtom) {
  const formula = owner.parent, branch = owner.parentBranch;
  if (!formula || formula.parent || typeof branch !== "string") return false;
  const atoms = formula.branch(branch);
  return atoms?.[atoms.length - 1] === owner;
}

const isRows = (atom: MathTypingAtom): atom is MathTypingRows =>
  typeof (atom as Partial<MathTypingRows>).getCell === "function" && typeof (atom as Partial<MathTypingRows>).colCount === "number";

/**
 * The box the caret ends a number in, written up, down, under a bar or under a root: what is written after the number
 * leaves it, whether typed or written with the tools. Not a box the writer took back into (`held`).
 */
export function mathNumberBoxEnding(atom: MathTypingAtom, held?: { owner: MathTypingAtom; branch: string } | null): { owner: MathTypingAtom; branch: string } | null {
  const owner = atom.parent, branch = atom.parentBranch;
  if (!owner || typeof branch !== "string" || !numberBox(owner, branch)) return null;
  if (held && held.owner === owner && held.branch === branch) return null;
  const atoms = owner.branch(branch);
  if (!atoms || atoms[atoms.length - 1] !== atom) return null;
  const written = atoms.filter(item => item.type !== "first");
  if (!written.length || written.some(item => item.mode === "text" || typeof item.value !== "string")) return null;
  return NUMBER.test(written.map(item => item.value).join("")) ? { owner, branch } : null;
}

/**
 * The letters that become symbols as they are typed. Only names no one writes as a product of letters: point and
 * line names such as AA₁, EE₁, mn or xx stay letters, as do units such as cm and kg. Anything else, π among them, is
 * picked by name from the list the letters bring up, so pinyin such as pingxing is never cut short by a symbol.
 */
export const CHALKLEE_MATH_INLINE_SHORTCUTS: Record<string, string> = {
  "<=": "\\le", ">=": "\\ge", "!=": "\\ne", "+-": "\\pm", "-+": "\\mp",
  "->": "\\to", "=>": "\\Rightarrow", "<=>": "\\Leftrightarrow", "...": "\\cdots", "*": "\\times",
  "''": "^{\\doubleprime}",
  sin: "\\sin", cos: "\\cos", tan: "\\tan", cot: "\\cot", arcsin: "\\arcsin", arccos: "\\arccos", arctan: "\\arctan",
  log: "\\log", ln: "\\ln", lg: "\\lg", lim: "\\lim", exp: "\\exp", max: "\\max", min: "\\min",
  sqrt: "\\sqrt{#?}", infty: "\\infty",
  alpha: "\\alpha", beta: "\\beta", gamma: "\\gamma", delta: "\\delta", epsilon: "\\varepsilon", varepsilon: "\\varepsilon",
  zeta: "\\zeta", eta: "\\eta", theta: "\\theta", lambda: "\\lambda", sigma: "\\sigma", omega: "\\omega",
  varphi: "\\varphi", phi: "\\varphi", rho: "\\rho", tau: "\\tau", psi: "\\psi", kappa: "\\kappa", iota: "\\iota",
  Gamma: "\\Gamma", Delta: "\\Delta", Theta: "\\Theta", Lambda: "\\Lambda", Sigma: "\\Sigma", Phi: "\\Phi", Omega: "\\Omega", Psi: "\\Psi"
};

/** A system of equations or other rows and columns of boxes, as the field holds it. */
export interface MathTypingRows extends MathTypingAtom {
  rowCount: number;
  colCount: number;
  getCell(row: number, column: number): readonly MathTypingAtom[] | undefined;
}

/** Where Enter goes in rows: on to an empty row already there, to a new row, or out of the rows from an empty last one. */
export type MathEnterStep = { kind: "next-row"; cell: readonly MathTypingAtom[] } | { kind: "add-row" } | { kind: "finish" };

/** A box with nothing written in it: an empty box, or one with only the comma a piecewise function's rows come with. */
const unwritten = (cell: readonly MathTypingAtom[] | undefined) => !cell || cell.every(atom => atom.type === "first" || atom.type === "placeholder" || atom.value === ",");

/**
 * A row that ends its first box with a comma, as a piecewise function's value is written before its condition: a row
 * added after it is written the same way.
 */
export function mathRowEndsWithComma(rows: MathTypingRows, row: number): boolean {
  if (rows.colCount < 2) return false;
  const written = (rows.getCell(row, 0) ?? []).filter(atom => atom.type !== "first" && atom.type !== "placeholder");
  return written[written.length - 1]?.value === ",";
}

/** The sign * writes: a dot in a formula with vectors, where a⃗·b⃗ is their product, and the times sign elsewhere. */
export function mathTimesSign(formula: string): "\\cdot" | "\\times" {
  return /\\(?:vec|overrightarrow)\b/.test(formula) ? "\\cdot" : "\\times";
}

/**
 * Enter in a system of equations starts its next row: the empty row a new system comes with, or a new one. Enter
 * in an empty last row is done with the rows, as an empty item ends a list.
 */
export function mathEnterStep(atom: MathTypingAtom, rows: MathTypingRows): MathEnterStep | null {
  let child = atom;
  while (child.parent && child.parent !== rows) child = child.parent;
  const branch = child.parentBranch;
  if (child.parent !== rows || !Array.isArray(branch)) return null;
  const row = branch[0];
  const next = row < rows.rowCount - 1 ? rows.getCell(row + 1, 0) : undefined;
  if (next && Array.from({ length: rows.colCount }, (_, column) => rows.getCell(row + 1, column)).every(unwritten)) return { kind: "next-row", cell: next };
  const empty = Array.from({ length: rows.colCount }, (_, column) => rows.getCell(row, column)).every(unwritten);
  return empty && row === rows.rowCount - 1 && rows.rowCount > 1 ? { kind: "finish" } : { kind: "add-row" };
}
