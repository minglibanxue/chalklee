import { describe, expect, it } from "vitest";
import { CHALKLEE_MATH_INLINE_SHORTCUTS, mathEnterStep, mathFractionToTakeBack, mathNumberBoxToLeave, mathRowEndsWithComma, mathSpaceStep, mathTimesSign, type MathTypingAtom, type MathTypingRows } from "./mathTyping";

type Spec = string | { type: string; value?: string; mode?: string; branches?: Record<string, Spec[]> };

/** A formula as the field holds it: each branch starts with a "first" atom marking its start, as the caret sees it. */
class Atom implements MathTypingAtom {
  type: string;
  value?: string;
  mode?: string;
  parent?: Atom;
  parentBranch?: string;
  branches: Record<string, Atom[]> = {};
  constructor(spec: Exclude<Spec, string>) {
    this.type = spec.type;
    this.value = spec.value;
    this.mode = spec.mode;
    for (const [name, children] of Object.entries(spec.branches ?? {})) {
      const atoms = [new Atom({ type: "first" }), ...children.map(child => new Atom(typeof child === "string" ? { type: "mord", value: child } : child))];
      for (const atom of atoms) { atom.parent = this; atom.parentBranch = name; }
      this.branches[name] = atoms;
    }
  }
  branch(name: string) { return this.branches[name]; }
  /** The atom the caret is after, at the end of a branch reached by names and indices. */
  end(...path: (string | number)[]): Atom {
    let atom: Atom = this;
    for (const step of path) atom = typeof step === "number" ? atom.branches.body[step] : atom.branches[step][atom.branches[step].length - 1];
    return atom;
  }
}

const root = (...body: Spec[]) => new Atom({ type: "root", branches: { body } });
const fraction = (above: Spec[], below: Spec[]): Spec => ({ type: "genfrac", branches: { above, below } });
const scripted = (base: string, scripts: { superscript?: Spec[]; subscript?: Spec[] }): Spec => ({ type: "mord", value: base, branches: scripts });

describe("two slashes in a row", () => {
  it("take back the fraction the first began while its denominator is empty", () => {
    const formula = root("A", "B", fraction(["C", "D"], []));
    const bar = formula.branches.body[3];
    expect(mathFractionToTakeBack(formula.end(3, "below"), "/")).toBe(bar);
    expect(mathFractionToTakeBack(formula.end(3, "below"), "D")).toBeNull();
    expect(mathFractionToTakeBack(formula.end(3, "above"), "/")).toBeNull();
    const written = root(fraction(["1"], ["2"]));
    expect(mathFractionToTakeBack(written.end(1, "below"), "/")).toBeNull();
  });
});

describe("Space ends the box the caret is in", () => {
  it("leaves the formula from outside every box", () => {
    const formula = root("x", "+", "1");
    expect(mathSpaceStep(formula.end(3))).toEqual({ kind: "leave" });
    expect(mathSpaceStep(formula.branches.body[0])).toEqual({ kind: "leave" });
  });

  it("goes from a numerator to its denominator, then past the fraction", () => {
    const formula = root("y", "=", fraction(["1"], ["2"]), "x");
    const bar = formula.branches.body[3];
    expect(mathSpaceStep(formula.end(3, "above"))).toEqual({ kind: "branch", owner: bar, branch: "below" });
    expect(mathSpaceStep(formula.end(3, "below"))).toEqual({ kind: "after", owner: bar });
  });

  it("goes from a subscript to the superscript written with it, and from an exponent past its base", () => {
    const formula = root(scripted("x", { subscript: ["1"], superscript: ["2"] }), scripted("a", { superscript: ["n"] }));
    const [, x, a] = formula.branches.body;
    expect(mathSpaceStep(formula.end(1, "subscript"))).toEqual({ kind: "branch", owner: x, branch: "superscript" });
    expect(mathSpaceStep(formula.end(1, "superscript"))).toEqual({ kind: "after", owner: x });
    expect(mathSpaceStep(formula.end(2, "superscript"))).toEqual({ kind: "after", owner: a });
  });

  it("goes from a root's index to its radicand", () => {
    const formula = root({ type: "surd", branches: { above: ["3"], body: ["2"] } }, "x");
    const surd = formula.branches.body[1];
    expect(mathSpaceStep(formula.end(1, "above"))).toEqual({ kind: "branch", owner: surd, branch: "body" });
    expect(mathSpaceStep(formula.end(1, "body"))).toEqual({ kind: "after", owner: surd });
  });

  it("passes over brackets, which are characters to whoever types them", () => {
    const inParentheses = root({ type: "leftright", branches: { body: ["x", "+", "1"] } });
    expect(mathSpaceStep(inParentheses.branches.body[1].end("body"))).toEqual({ kind: "leave" });
    const inDenominator = root(fraction(["1"], [{ type: "leftright", branches: { body: ["x", "+", "1"] } }]));
    const bar = inDenominator.branches.body[1];
    expect(mathSpaceStep(bar.branches.below[1].end("body"))).toEqual({ kind: "after", owner: bar });
  });
});

describe("Space after a number that ends the formula", () => {
  it("leaves the formula at once, the number's box being done", () => {
    expect(mathSpaceStep(root("x", "=", fraction(["1"], ["2"])).end(3, "below"))).toEqual({ kind: "leave", afterNumber: true });
    expect(mathSpaceStep(root(scripted("x", { superscript: ["2"] })).end(1, "superscript"))).toEqual({ kind: "leave", afterNumber: true });
    expect(mathSpaceStep(root("A", scripted("D", { subscript: ["1", "0"] })).end(2, "subscript"))).toEqual({ kind: "leave", afterNumber: true });
    expect(mathSpaceStep(root({ type: "surd", branches: { body: ["3"] } }).end(1, "body"))).toEqual({ kind: "leave", afterNumber: true });
  });

  it("ends only the box for letters, a number with more after it, a subscript before its superscript or one taken back", () => {
    const letters = root(scripted("a", { subscript: ["n"] }));
    expect(mathSpaceStep(letters.end(1, "subscript"))).toEqual({ kind: "after", owner: letters.branches.body[1] });
    const more = root(scripted("x", { superscript: ["2"] }), "+", "1");
    expect(mathSpaceStep(more.end(1, "superscript"))).toEqual({ kind: "after", owner: more.branches.body[1] });
    const both = root(scripted("x", { subscript: ["1"], superscript: [] }));
    expect(mathSpaceStep(both.end(1, "subscript"))).toEqual({ kind: "branch", owner: both.branches.body[1], branch: "superscript" });
    const taken = root(scripted("x", { superscript: ["2"] }));
    const x = taken.branches.body[1];
    expect(mathSpaceStep(taken.end(1, "superscript"), { owner: x, branch: "superscript" })).toEqual({ kind: "after", owner: x });
  });

  it("ends only the box in a structure or brackets", () => {
    const inNumerator = root(fraction([scripted("x", { superscript: ["2"] })], ["2"]));
    const x = inNumerator.branches.body[1].branches.above[1];
    expect(mathSpaceStep(x.end("superscript"))).toEqual({ kind: "after", owner: x });
    const inBrackets = root({ type: "leftright", branches: { body: [scripted("x", { superscript: ["2"] })] } });
    const y = inBrackets.branches.body[1].branches.body[1];
    expect(mathSpaceStep(y.end("superscript"))).toEqual({ kind: "after", owner: y });
  });
});

describe("a number written in a box is done once something else is typed", () => {
  const exponent = root(scripted("x", { superscript: ["1", "0"] }));
  const atEnd = exponent.end(1, "superscript");

  it("keeps digits and the decimal point in the box, so x^10 and 0.5 stay whole", () => {
    expect(mathNumberBoxToLeave(atEnd, "0")).toBeNull();
    expect(mathNumberBoxToLeave(atEnd, ".")).toBeNull();
    expect(mathNumberBoxToLeave(atEnd, " ")).toBeNull();
  });

  it("leaves an exponent, an index, a denominator or a radicand for operators, letters and brackets", () => {
    const x = exponent.branches.body[1];
    for (const char of ["+", "-", "=", ")", ",", "x", "A", "^", "_", "'"]) expect(mathNumberBoxToLeave(atEnd, char)).toEqual({ owner: x, branch: "superscript" });
    const half = root(fraction(["1"], ["2"]));
    expect(mathNumberBoxToLeave(half.end(1, "below"), "x")).toEqual({ owner: half.branches.body[1], branch: "below" });
    const radical = root({ type: "surd", branches: { body: ["3"] } });
    expect(mathNumberBoxToLeave(radical.end(1, "body"), "x")).toEqual({ owner: radical.branches.body[1], branch: "body" });
    const index = root(scripted("a", { subscript: ["1"] }));
    expect(mathNumberBoxToLeave(index.end(1, "subscript"), "B")).toEqual({ owner: index.branches.body[1], branch: "subscript" });
  });

  it("reads negative and decimal numbers as numbers", () => {
    const negative = root(scripted("a", { superscript: ["-", "1"] }));
    expect(mathNumberBoxToLeave(negative.end(1, "superscript"), "+")).not.toBeNull();
    const decimal = root(fraction(["1"], ["0", ".", "5"]));
    expect(mathNumberBoxToLeave(decimal.end(1, "below"), "+")).not.toBeNull();
  });

  it("stays in a box with letters, an empty box, a numerator, or before the box's end", () => {
    const letters = root(scripted("a", { subscript: ["n"] }));
    expect(mathNumberBoxToLeave(letters.end(1, "subscript"), "+")).toBeNull();
    const empty = root(scripted("x", { superscript: [] }));
    expect(mathNumberBoxToLeave(empty.end(1, "superscript"), "-")).toBeNull();
    const numerator = root(fraction(["1"], ["2"]));
    expect(mathNumberBoxToLeave(numerator.end(1, "above"), "+")).toBeNull();
    const middle = root(scripted("x", { superscript: ["1", "0"] }));
    expect(mathNumberBoxToLeave(middle.branches.body[1].branches.superscript[1], "+")).toBeNull();
    const outside = root("2", "+");
    expect(mathNumberBoxToLeave(outside.end(1), "x")).toBeNull();
  });

  it("keeps what is typed in a box the writer took back into", () => {
    const formula = root(scripted("x", { superscript: ["2"] }));
    const x = formula.branches.body[1];
    expect(mathNumberBoxToLeave(formula.end(1, "superscript"), "n", { owner: x, branch: "superscript" })).toBeNull();
    expect(mathNumberBoxToLeave(formula.end(1, "superscript"), "n", { owner: x, branch: "subscript" })).not.toBeNull();
  });
});

describe("letters that become symbols", () => {
  it("never turns point names, products of letters or units into symbols", () => {
    for (const letters of ["AA", "EE", "CC", "nn", "uu", "vv", "xx", "oo", "ee", "ii", "mm", "cm", "km", "kg", "sh", "ch", "th", "in", "or", "of", "sub", "deg", "dx", "pi"]) {
      expect(CHALKLEE_MATH_INLINE_SHORTCUTS[letters]).toBeUndefined();
    }
  });

  it("writes functions, Greek letters and relations by their names", () => {
    expect(CHALKLEE_MATH_INLINE_SHORTCUTS).toMatchObject({ sin: "\\sin", lg: "\\lg", alpha: "\\alpha", ">=": "\\ge", "!=": "\\ne", sqrt: "\\sqrt{#?}", "*": "\\times" });
  });
});

/** Rows of single boxes, as a system of equations is held: each cell starts with its "first" atom. */
function system(...rowsWritten: (string[] | null)[]): MathTypingRows & { cells: Atom[][] } {
  const rows: MathTypingRows & { cells: Atom[][] } = {
    type: "array", rowCount: rowsWritten.length, colCount: 1, cells: [],
    branch: () => undefined,
    getCell: (row, column) => column === 0 ? rows.cells[row] : undefined
  };
  rows.cells = rowsWritten.map((written, row) => {
    const atoms = [new Atom({ type: "first" }), ...(written ? written.map(value => new Atom({ type: "mord", value })) : [new Atom({ type: "placeholder" })])];
    for (const atom of atoms) { atom.parent = rows as unknown as Atom; atom.parentBranch = [row, 0] as unknown as string; }
    return atoms;
  });
  return rows;
}

describe("Enter in a system of equations", () => {
  it("goes on to the empty row a new system comes with", () => {
    const rows = system(["x"], null);
    expect(mathEnterStep(rows.cells[0][1], rows)).toEqual({ kind: "next-row", cell: rows.cells[1] });
  });

  it("adds a row after a written row, and is done with the rows from an empty last one", () => {
    const rows = system(["x"], ["y"], null);
    expect(mathEnterStep(rows.cells[0][1], rows)).toEqual({ kind: "add-row" });
    expect(mathEnterStep(rows.cells[1][1], rows)).toEqual({ kind: "next-row", cell: rows.cells[2] });
    expect(mathEnterStep(rows.cells[2][1], rows)).toEqual({ kind: "finish" });
    const written = system(["x"], ["y"]);
    expect(mathEnterStep(written.cells[1][1], written)).toEqual({ kind: "add-row" });
  });

  it("does nothing outside the rows' boxes", () => {
    const rows = system(["x"], null);
    expect(mathEnterStep(root("x").end(1), rows)).toBeNull();
  });
});

/** Rows of two boxes each, as a piecewise function's values and conditions. */
function pieces(...rowsWritten: string[][][]) {
  const rows: MathTypingRows & { cells: Atom[][][] } = {
    type: "array", rowCount: rowsWritten.length, colCount: 2, cells: [], parent: root(),
    branch: () => undefined,
    getCell: (row, column) => rows.cells[row]?.[column]
  };
  rows.cells = rowsWritten.map((row, index) => row.map((written, column) => {
    const atoms = [new Atom({ type: "first" }), ...(written.length ? written.map(value => new Atom({ type: value === "," ? "mpunct" : "mord", value })) : [new Atom({ type: "placeholder" })])];
    for (const atom of atoms) { atom.parent = rows as unknown as Atom; atom.parentBranch = [index, column] as unknown as string; }
    return atoms;
  }));
  return rows;
}

describe("a piecewise function", () => {
  it("goes from a value to its condition with Space, and past the rows from the condition", () => {
    const rows = pieces([["1", ","], []], [[], []]);
    expect(mathSpaceStep(rows.cells[0][0][1])).toEqual({ kind: "cell", cell: rows.cells[0][1] });
    const step = mathSpaceStep(rows.cells[0][1][1]);
    expect(step.kind).toBe("after");
  });

  it("goes on to the empty row the function comes with, though it has its comma", () => {
    const rows = pieces([["1", ","], ["x"]], [[","], []]);
    expect(mathEnterStep(rows.cells[0][1][1], rows)).toEqual({ kind: "next-row", cell: rows.cells[1][0] });
    expect(mathEnterStep(rows.cells[1][1][1], rows)).toEqual({ kind: "finish" });
  });

  it("writes the comma of the row above in a row added after it", () => {
    expect(mathRowEndsWithComma(pieces([["1", ","], ["x"]]), 0)).toBe(true);
    expect(mathRowEndsWithComma(pieces([["1"], ["x"]]), 0)).toBe(false);
    expect(mathRowEndsWithComma(system(["x", ","]), 0)).toBe(false);
  });
});

describe("the sign * writes", () => {
  it("is a dot among vectors and the times sign elsewhere", () => {
    expect(mathTimesSign("\\vec{a}")).toBe("\\cdot");
    expect(mathTimesSign("\\overrightarrow{AB}")).toBe("\\cdot");
    expect(mathTimesSign("3")).toBe("\\times");
    expect(mathTimesSign("\\vector")).toBe("\\times");
  });
});
