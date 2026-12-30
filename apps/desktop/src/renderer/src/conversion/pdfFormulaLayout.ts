import type { TextItem } from "pdfjs-dist/types/src/display/api";

/**
 * Formulas an equation editor printed (Word, WPS): their glyphs are all in the text layer, their structure is where
 * those glyphs and a few rules stand. A fraction is what stands centred over and under a short bar, a root what a bar
 * from the top of "√" covers, a system the rows stacked right of a "{". Each is rebuilt from positions alone, exactly
 * as printed; whatever positions do not settle is left to the strips recognized from pixels.
 */

/** `parts`: the printed glyphs folded into this run (its scripts, an arrow's conditions, a fraction's halves). `italic`:
 * printed as math italic letters (𝑥), whatever the font says. `box`: the printed extent of a rebuilt formula, whose
 * `y` is its line's baseline. */
export type PdfRun = { item: TextItem; x: number; y: number; height: number; width: number; math?: { prefix: string; latex: string }; parts?: PdfRun[];
  italic?: boolean; equation?: boolean; box?: { top: number; bottom: number } };
export type PdfRule = [number, number, number, number];

const top = (run: PdfRun) => run.box?.top ?? run.y - run.height;
const bottom = (run: PdfRun) => run.box?.bottom ?? run.y;
const right = (run: PdfRun) => run.x + run.width;
const center = (run: PdfRun) => run.x + run.width / 2;
export const printedRunParts = (run: PdfRun): PdfRun[] => run.parts ?? [run];

/** Even when columns cross in the reading order, the glyphs over and under an individual bar stay together.
 * Only attest to ordinary products when their type size, positions and literal characters agree. */
export function baselineFractions(runs: readonly PdfRun[]): string[] {
  const found: string[] = [], uncertain = new Set<string>();
  for (const { equation, math, parts } of runs) {
    if (!equation || !math || !parts?.length) continue;
    const fraction = /^\\[dt]?frac\{([^{}]+)\}\{([^{}]+)\}$/.exec(math.latex.replace(/\^\{([A-Za-z])\}/g, "^$1"));
    if (!fraction) continue;
    const sides = fraction.slice(1).map(side => side.replace(/[\s^]/g, ""));
    if (!sides.every(side => /\d[A-Za-z(]/.test(side))) continue;
    const key = sides.join("/"), size = parts[0].height;
    const first = Math.min(...parts.map(part => part.y)), last = Math.max(...parts.map(part => part.y));
    const row = (y: number) => parts.filter(part => Math.abs(part.y - y) <= size * .08).sort((a, b) => a.x - b.x);
    const upper = row(first), lower = row(last);
    const text = (line: PdfRun[]) => line.map(part => part.item.str).join("").replace(/\s/g, "").replace(/−/g, "-");
    if (last - first < size * .8 || upper.length + lower.length !== parts.length
      || parts.some(part => Math.abs(part.height - size) > size * .1)
      || math.latex.includes("^") || text(upper) + "/" + text(lower) !== key) uncertain.add(key);
    else found.push(key);
  }
  return found.filter(key => !uncertain.has(key));
}

/** Mathematical alphanumerics (𝑥, 𝐀, ℎ) as the letters they style: italic ones are what math letters are anyway. */
const MATH_ALPHANUMERIC = /[\u{1D400}-\u{1D7FF}ℎ]/u;
const DOUBLE_STRUCK = /[\u{1D538}-\u{1D56B}ℂℕℚℝℤ]/u;
const BOLD = /[\u{1D400}-\u{1D433}\u{1D6A8}-\u{1D6E1}\u{1D7CE}-\u{1D7D7}]/u;

/** A run with its math alphanumerics as plain letters, marked italic when they were; ℝ and the like stay as printed. */
export function plainMathLetters(run: PdfRun): PdfRun {
  if (!MATH_ALPHANUMERIC.test(run.item.str)) return run;
  const italic = [...run.item.str].some(char => MATH_ALPHANUMERIC.test(char) && !BOLD.test(char) && !DOUBLE_STRUCK.test(char));
  const str = [...run.item.str].map(char => MATH_ALPHANUMERIC.test(char) && !DOUBLE_STRUCK.test(char) ? char.normalize("NFKC") : char).join("");
  return { ...run, item: { ...run.item, str }, italic: run.italic || italic, equation: true };
}

const SYMBOLS: Record<string, string> = {
  "−": "-", "–": "-", "﹣": "-", "－": "-", "＋": "+", "＝": "=", "＜": "<", "＞": ">", "×": "\\times ", "÷": "\\div ", "±": "\\pm ", "∓": "\\mp ",
  "·": "\\cdot ", "⋅": "\\cdot ", "∙": "\\cdot ", "•": "\\cdot ", "≤": "\\le ", "⩽": "\\le ", "≦": "\\le ", "≥": "\\ge ", "⩾": "\\ge ", "≧": "\\ge ", "≠": "\\ne ", "≈": "\\approx ",
  "≡": "\\equiv ", "∼": "\\sim ", "～": "\\sim ", "∽": "\\backsim ", "≌": "\\cong ", "≅": "\\cong ", "∝": "\\propto ", "≪": "\\ll ", "≫": "\\gg ",
  "∠": "\\angle ", "△": "\\triangle ", "▵": "\\triangle ", "⊥": "\\perp ", "∥": "\\parallel ", "‖": "\\parallel ", "°": "^{\\circ}", "∘": "\\circ ", "′": "'", "″": "''",
  "∞": "\\infty ", "∈": "\\in ", "∉": "\\notin ", "∋": "\\ni ", "⊂": "\\subset ", "⊆": "\\subseteq ", "⊊": "\\subsetneq ", "⫋": "\\subsetneqq ", "⊃": "\\supset ", "⊇": "\\supseteq ",
  "∪": "\\cup ", "∩": "\\cap ", "∅": "\\varnothing ", "∁": "\\complement ", "→": "\\rightarrow ", "⟶": "\\longrightarrow ", "←": "\\leftarrow ", "↔": "\\leftrightarrow ",
  "⇒": "\\Rightarrow ", "⟹": "\\Longrightarrow ", "⇔": "\\Leftrightarrow ", "⟺": "\\Longleftrightarrow ", "⇐": "\\Leftarrow ", "∵": "\\because ", "∴": "\\therefore ",
  "∀": "\\forall ", "∃": "\\exists ", "¬": "\\neg ", "∧": "\\wedge ", "∨": "\\vee ", "⊙": "\\odot ", "⊕": "\\oplus ", "∑": "\\sum ", "∏": "\\prod ", "∫": "\\int ",
  "∮": "\\oint ", "∂": "\\partial ", "∇": "\\nabla ", "∆": "\\Delta ", "…": "\\ldots ", "⋯": "\\cdots ", "⋮": "\\vdots ", "⟨": "\\langle ", "⟩": "\\rangle ",
  "⌊": "\\lfloor ", "⌋": "\\rfloor ", "⌈": "\\lceil ", "⌉": "\\rceil ", "√": "\\surd ", "，": ",", "：": ":", "；": ";", "（": "(", "）": ")", "［": "[", "］": "]",
  "%": "\\%", "#": "\\#", "&": "\\&", "$": "\\$", "_": "\\_", "{": "\\{", "}": "\\}", "\\": "\\backslash ", "^": "\\wedge ", "~": "\\sim "
};
const GREEK: Record<string, string> = {
  α: "alpha", β: "beta", γ: "gamma", δ: "delta", ε: "varepsilon", ϵ: "epsilon", ζ: "zeta", η: "eta", θ: "theta", ϑ: "vartheta", ι: "iota", κ: "kappa", λ: "lambda",
  μ: "mu", ν: "nu", ξ: "xi", π: "pi", ϖ: "varpi", ρ: "rho", ϱ: "varrho", σ: "sigma", ς: "varsigma", τ: "tau", υ: "upsilon", φ: "varphi", ϕ: "phi", χ: "chi", ψ: "psi",
  ω: "omega", Γ: "Gamma", Δ: "Delta", Θ: "Theta", Λ: "Lambda", Ξ: "Xi", Π: "Pi", Σ: "Sigma", Υ: "Upsilon", Φ: "Phi", Ψ: "Psi", Ω: "Omega"
};
const FUNCTIONS = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "log", "ln", "lg", "exp", "lim", "max", "min", "sup", "inf", "det", "gcd"]);

/** A run's printed characters in LaTeX. Upright Latin letters stay upright; math letters are italic as LaTeX sets them. */
export function runLatex(text: string, upright: boolean): string {
  let out = "", letters = "", words = "";
  const flushLetters = () => {
    if (!letters) return;
    out += !upright ? letters : FUNCTIONS.has(letters) ? `\\${letters} ` : `\\mathrm{${letters}}`;
    letters = "";
  };
  const flushWords = () => { if (words) { out += `\\text{${words}}`; words = ""; } };
  for (const char of text) {
    if (DOUBLE_STRUCK.test(char)) { flushLetters(); flushWords(); out += `\\mathbb{${char.normalize("NFKC")}}`; continue; }
    if (/[A-Za-z]/.test(char)) { flushWords(); letters += char; continue; }
    flushLetters();
    if (/[\p{Script=Han}　-〿！-／？]/u.test(char) && !SYMBOLS[char]) { words += char; continue; }
    flushWords();
    if (/\s/.test(char)) continue;
    out += SYMBOLS[char] ?? (GREEK[char] ? `\\${GREEK[char]} ` : char);
  }
  flushLetters(); flushWords();
  return out.trim();
}

/** Whether a run's Latin letters print upright: neither in an italic face, slanted, nor math italic letters. */
export type UprightTest = (run: PdfRun) => boolean;

/**
 * The LaTeX of runs printed together: in reading order, smaller type raised or lowered right after a run is its script.
 * Rebuilt formulas inside keep their own LaTeX.
 */
export function layoutLatex(runs: readonly PdfRun[], upright: UprightTest): string {
  const sorted = [...runs].sort((a, b) => a.x - b.x);
  let out = "", base: PdfRun | undefined, reach = -Infinity;
  for (let index = 0; index < sorted.length; index++) {
    const run = sorted[index];
    const script = (candidate: PdfRun) => {
      if (!base || base.math?.latex.startsWith("\\begin") || !(candidate.height < base.height * .82) || candidate.x - reach > base.height * .5) return undefined;
      const dy = candidate.y - base.y;
      // Smaller type set right on, or just under, the line of what it follows is its subscript, however little it drops.
      return dy > base.height * .08 && dy < base.height * .6 || dy >= -base.height * .03 && dy <= base.height * .08 && candidate.x - reach < base.height * .25 ? "_"
        : dy < -base.height * .15 && dy > -base.height * .9 ? "^" : undefined;
    };
    const kind = script(run);
    if (kind) {
      const group = [run];
      reach = Math.max(reach, right(run));
      // One script printed in runs of different sizes or heights (k+ and 1) is still one.
      while (index + 1 < sorted.length && script(sorted[index + 1]) === kind) { group.push(sorted[++index]); reach = Math.max(reach, right(group.at(-1)!)); }
      const inner = layoutLatex(group, upright);
      out += kind === "^" && /^'+$/.test(inner) ? inner : `${kind}{${inner}}`;
      continue;
    }
    const latex = run.math ? (run.math.prefix ? runLatex(run.math.prefix, true) : "") + run.math.latex : runLatex(run.item.str, upright(run));
    // A command ends where the letter after it is told apart: \Delta H.
    out += (/\\[A-Za-z]+$/.test(out) && /^[A-Za-z]/.test(latex) ? " " : "") + latex;
    base = run; reach = right(run);
  }
  return out.replace(/\s+$/, "");
}

/** The baseline of the line a formula stands in: that of the full-size neighbours level with its middle. */
function lineBaseline(parts: readonly PdfRun[], runs: readonly PdfRun[], fallback: number, body: number): number {
  const from = Math.min(...parts.map(top)), to = Math.max(...parts.map(bottom)), left = Math.min(...parts.map(part => part.x)), end = Math.max(...parts.map(right));
  const middle = (from + to) / 2;
  const level = runs.filter(run => !parts.includes(run) && run.height >= body * .9 && !run.box && top(run) < middle && run.y > middle - body * .1
    && (run.x >= end - 1 ? run.x - end : left - right(run)) < body * 4)
    .sort((a, b) => Math.min(Math.abs(a.x - end), Math.abs(right(a) - left)) - Math.min(Math.abs(b.x - end), Math.abs(right(b) - left)));
  return level[0]?.y ?? fallback;
}

function merged(parts: PdfRun[], latex: string, y: number, body: number, extent: PdfRule[] = []): PdfRun {
  const x = Math.min(...parts.map(part => part.x), ...extent.map(rule => rule[0])), end = Math.max(...parts.map(right), ...extent.map(rule => rule[0] + rule[2]));
  const printed = parts.flatMap(printedRunParts);
  return { item: { ...parts[0].item, str: printed.map(part => part.item.str).join("") }, x, y, width: end - x, height: Math.max(body, ...parts.filter(part => !part.box).map(part => part.height)),
    math: { prefix: "", latex }, parts: printed, equation: true,
    box: { top: Math.min(...parts.map(top), ...extent.map(rule => rule[1])), bottom: Math.max(y, ...parts.map(bottom)) } };
}

/** The bar of a root sign drawn with it in one stroke: `points` go down to its foot, up to its top, and along over what it covers. */
export function drawnRootBar(points: readonly (readonly [number, number])[]): PdfRule | undefined {
  const flat = (a?: readonly [number, number], b?: readonly [number, number]) => !!a && !!b && Math.abs(a[1] - b[1]) <= .3 && Math.abs(a[0] - b[0]) >= 2;
  const path = flat(points.at(-2), points.at(-1)) ? points : flat(points[0], points[1]) ? [...points].reverse() : [];
  if (path.length < 4 || path.length > 7) return undefined;
  const [foot, start, end] = path.slice(-3), rise = foot[1] - start[1];
  if (end[0] <= start[0] || rise < 4 || start[0] < foot[0] || start[0] - foot[0] > rise) return undefined;
  // Its foot is the lowest point, its bar the highest, and the small stroke it opens with stands left of the foot.
  if (path.slice(0, -3).some(([x, y]) => x > foot[0] + .3 || y >= foot[1] || y <= start[1] + rise * .1)) return undefined;
  return [start[0], start[1], end[0] - start[0], 0];
}

/**
 * Fractions, roots and overlines from the bars printed with them, innermost first, then systems of equations from their
 * brace; runs consumed are replaced by one rebuilt formula each, standing on its line's baseline. Returns the rules used,
 * and `unsettled`: root signs drawn on the page whose formula could not be rebuilt. `signs`: those of `drawn` that are a
 * whole root sign by their shape.
 */
export function rebuildPdfFormulas(input: readonly PdfRun[], rules: readonly PdfRule[], body: number, upright: UprightTest, pageWidth: number, drawn: readonly PdfRule[] = [], signs: ReadonlySet<PdfRule> = new Set()): { runs: PdfRun[]; rules: Set<number>; marks: PdfRule[]; unsettled: PdfRule[] } {
  let runs = input.map(plainMathLetters);
  // A root sign printed in one run with what it covers is cut where its bar begins.
  runs = runs.flatMap(run => {
    const sign = run.item.str.match(/^\s*([√∛∜])\s*(\S.*)$/u);
    const bar = sign && rules.find(rule => rule[0] > run.x + run.height * .3 && rule[0] < right(run) - run.height * .2 && rule[1] <= run.y - run.height * .5 && rule[1] >= run.y - run.height * 2.4);
    if (!sign || !bar) return [run];
    return [{ ...run, item: { ...run.item, str: sign[1] }, width: bar[0] - run.x }, { ...run, item: { ...run.item, str: sign[2] }, x: bar[0], width: right(run) - bar[0] }];
  });
  // TeX's root sign hangs from its bar, its own line at the top: it stands on the line of what it covers.
  runs = runs.map(run => {
    if (!/^\s*√\s*$/.test(run.item.str)) return run;
    const bar = rules.find(rule => Math.abs(right(run) - rule[0]) <= run.height * .25 && Math.abs(rule[1] - run.y) <= run.height * .15);
    if (!bar) return run;
    const first = runs.filter(other => other !== run && Math.abs(other.x - bar[0]) <= run.height * .6 && other.y > bar[1] + run.height * .4 && other.y < bar[1] + run.height * 2.4).sort((a, b) => a.y - b.y)[0];
    return { ...run, y: first?.y ?? run.y + run.height * .83 };
  });
  // A run that goes on past the bar with the stop after the root is cut there: "7 ." under a bar over its 7.
  runs = runs.flatMap(run => {
    const text = run.item.str.match(/^\s*([\dA-Za-z]+)\s*([,.;，．。；].*)$/u);
    const bar = text && !run.math && rules.find(rule => rule[0] <= run.x + 1.5 && rule[0] >= run.x - run.height * 6 && rule[0] + rule[2] > run.x + 1.5 && rule[0] + rule[2] < right(run) - 1.5 && rule[1] <= run.y - run.height * .5 && rule[1] >= run.y - run.height * 1.3);
    if (!text || !bar) return [run];
    const end = bar[0] + bar[2];
    return [{ ...run, item: { ...run.item, str: text[1] }, width: end - run.x }, { ...run, item: { ...run.item, str: text[2] }, x: end, width: right(run) - end }];
  });
  const used = new Set<number>(), marks: PdfRule[] = [], unsettled: PdfRule[] = [], read = new Set<PdfRule>();
  const pending = rules.map((rule, index) => ({ rule, index })).filter(({ rule }) => rule[2] >= 2 && rule[2] < pageWidth * .4 && rule[3] <= 1.5).sort((a, b) => a.rule[2] - b.rule[2]);
  // Comparing nested bars revisits the same signs many times. A merge
  // replaces the runs, and can consume a sign that was available before it.
  let indexed: PdfRun[] | undefined, radicals: PdfRun[] = [];
  const radicalAt = ([left, y]: PdfRule) => {
    if (indexed !== runs) {
      indexed = runs;
      radicals = runs.filter(run => /^[√∛∜]$/.test(run.item.str.trim()));
    }
    return radicals.find(run => Math.abs(right(run) - left) <= run.height * .4 && y <= run.y - run.height * .5 && y >= run.y - run.height * 2.4);
  };
  // Where a bar's root sign comes down to: its glyph's line, or the foot of a drawn tick.
  const footOf = (rule: PdfRule) => {
    const glyph = radicalAt(rule);
    if (glyph) return glyph.y;
    const tick = drawn.find(path => path[3] >= body * .5 && path[3] <= body * 3.6 && Math.abs(path[1] - rule[1]) <= 1.2 && rule[0] - path[0] >= 1.5 && rule[0] - path[0] <= body * 1.2 && Math.abs(path[0] + path[2] - rule[0]) <= 1);
    return tick ? tick[1] + tick[3] : undefined;
  };
  // What a bar holds is read before it: a root over a fraction, a fraction with a root in it.
  const encloses = (outer: PdfRule, inner: PdfRule) => {
    const middle = inner[0] + inner[2] / 2;
    if (outer === inner || middle <= outer[0] || middle >= outer[0] + outer[2] || inner[2] > outer[2] + 2) return false;
    const foot = footOf(outer);
    if (foot !== undefined) return inner[1] > outer[1] + .5 && inner[1] < foot;
    const innerFoot = footOf(inner);
    if (innerFoot !== undefined && inner[1] < outer[1] && innerFoot > outer[1]) return false;
    return Math.abs(inner[1] - outer[1]) > .5 && Math.abs(inner[1] - outer[1]) < body * 1.6;
  };
  while (pending.length) {
    const next = pending.findIndex(({ rule }) => !pending.some(other => encloses(rule, other.rule)));
    const { rule, index } = pending.splice(Math.max(0, next), 1)[0];
    const [left, y, width] = rule, end = left + width;
    const within = (run: PdfRun, slack = 1.5) => run.x >= left - slack && right(run) <= end + slack;
    const overlap = (run: PdfRun) => Math.min(right(run), end) - Math.max(run.x, left);
    // A root: the bar runs from the top of "√" over what it covers.
    const radical = radicalAt(rule);
    // Or one drawn: its tick rises from the left to where the bar starts, or is drawn with the bar as one shape.
    // It stands alone, with the strokes it is drawn with: a line of a figure meets others. Gives the whole sign.
    const alone = (tick: PdfRule): PdfRule | undefined => {
      const top = Math.min(tick[1], y), foot = tick[1] + tick[3];
      let x = tick[0];
      const inside = (path: PdfRule) => path[0] >= x - .6 && path[1] >= top - .6 && path[0] + path[2] <= end + body * .2 && path[1] + path[3] <= foot + .6;
      const touching = (path: PdfRule) => path[0] < end + 1 && path[0] + path[2] > x - 1 && path[1] < foot + 1 && path[1] + path[3] > top - 1;
      for (let grew = true; grew;) {
        grew = false;
        for (const path of drawn) {
          if (inside(path) || !touching(path) || path[2] > Math.max(body * .6, tick[3] * .45) || path[1] < top - .6 || path[1] + path[3] > foot + .6 || path[0] < tick[0] - body || path[0] + path[2] > end + .6) continue;
          x = path[0]; grew = true;
        }
      }
      return !signs.has(tick) && drawn.some(path => !inside(path) && touching(path)) ? undefined : [x, top, end - x, foot - top];
    };
    const tick = radical ? undefined : drawn.find(path => path[3] >= body * .5 && path[3] <= body * 3.6 && Math.abs(path[1] - y) <= 1.2 && left - path[0] >= 1.5 && left - path[0] <= body * 1.2
      && (Math.abs(path[0] + path[2] - left) <= 1 || path[0] + path[2] >= end - 1 && path[0] + path[2] <= end + 1.5) && !!alone(path));
    if (tick) {
      const foot = tick[1] + tick[3];
      const radicand = runs.filter(run => center(run) > left && center(run) < end && top(run) >= y - body * .6 && y <= top(run) + run.height * .5 && bottom(run) <= foot + body * .6);
      // The tick comes down to the line the root stands on.
      if (radicand.length && radicand.every(run => within(run, 2.5)) && Math.abs(Math.max(...radicand.map(bottom)) - foot) <= body * .4) {
        const degreeRuns = runs.filter(run => !radicand.includes(run) && run.height < body * .8 && right(run) >= tick[0] - body * .2 && right(run) <= left && run.x >= tick[0] - body * 1.5
          && run.y < foot - tick[3] * .3 && run.y > y - body * .6);
        const degree = degreeRuns.length ? layoutLatex(degreeRuns, upright) : "";
        const parts = [...degreeRuns, ...radicand];
        runs = [...runs.filter(run => !parts.includes(run)), merged(parts, `\\sqrt${degree ? `[${degree}]` : ""}{${layoutLatex(radicand, upright)}}`, lineBaseline(radicand, runs, Math.max(...radicand.map(run => run.y)), body), body, [rule, alone(tick)!])];
        used.add(index); marks.push(alone(tick)!); read.add(tick); continue;
      }
    }
    if (radical) {
      const radicand = runs.filter(run => run !== radical && center(run) > left && center(run) < end && top(run) >= y - body * .6 && y >= top(run) - body * .6 && y <= top(run) + run.height * .5 && bottom(run) <= radical.y + radical.height * .6);
      if (radicand.length && radicand.every(run => within(run))) {
        const sign = radical.item.str.trim();
        const degreeRuns = sign === "√" ? runs.filter(run => run !== radical && !radicand.includes(run) && run.height < radical.height * .8 && right(run) >= radical.x - radical.height * .2
          && right(run) <= radical.x + radical.width * .8 && run.x >= radical.x - radical.height * 1.5 && run.y < radical.y - radical.height * .25 && run.y > y - radical.height * .6) : [];
        const degree = sign === "∛" ? "3" : sign === "∜" ? "4" : degreeRuns.length ? layoutLatex(degreeRuns, upright) : "";
        const parts = [...degreeRuns, radical, ...radicand];
        runs = [...runs.filter(run => !parts.includes(run)), merged(parts, `\\sqrt${degree ? `[${degree}]` : ""}{${layoutLatex(radicand, upright)}}`, radical.y, body, [rule])];
        used.add(index); continue;
      }
    }
    const numerator = runs.filter(run => center(run) > left && center(run) < end && bottom(run) <= y + .6 && bottom(run) >= y - body * .9);
    // Set as large as the words, a half stands close under the bar, its type reaching over it by what no digit or letter
    // fills. Only with a numerator as close: a word under an overline has the line before it farther up.
    const close = numerator.length > 0 && numerator.every(run => bottom(run) >= y - body * .45);
    const below = (run: PdfRun) => top(run) >= y - .6 || close && !run.box && !/[\p{Script=Han}]/u.test(run.item.str) && run.y - run.height * .76 >= y - .6;
    const under = runs.filter(run => center(run) > left && center(run) < end && below(run) && top(run) <= y + body * .9 && !numerator.includes(run));
    // A tall brace of the next line reaches up to it, and is none of it.
    const denominator = under.filter(run => !/^\s*[{}]\s*$/.test(run.item.str) || under.some(other => other !== run && !/^\s*[{}]\s*$/.test(other.item.str) && Math.abs(other.y - run.y) < run.height * .3));
    const span = (list: PdfRun[]) => [Math.min(...list.map(run => run.x)), Math.max(...list.map(right))];
    const centred = (list: PdfRun[]) => { const [from, to] = span(list); return Math.abs((from + to) / 2 - (left + end) / 2) <= Math.max(1.2, width * .18); };
    // The bar is as long as the wider half: k over 2m.
    const spans = (list: PdfRun[]) => { const [from, to] = span(list); return to - from >= width - Math.max(3, body * .6); };
    if (numerator.length && denominator.length && [...numerator, ...denominator].every(run => within(run)) && centred(numerator) && centred(denominator) && (spans(numerator) || spans(denominator))
      // Words of the same line passing under the bar make it an underline, not a fraction.
      && !runs.some(run => !numerator.includes(run) && !denominator.includes(run) && overlap(run) > .5 && top(run) < y + .5 && bottom(run) > y - .5)) {
      const display = [...numerator, ...denominator].every(run => run.box || run.height >= body * .9);
      const parts = [...numerator, ...denominator];
      runs = [...runs.filter(run => !parts.includes(run)), merged(parts, `\\${display ? "dfrac" : "frac"}{${layoutLatex(numerator, upright)}}{${layoutLatex(denominator, upright)}}`,
        lineBaseline(parts, runs, y + body * .3, body), body, [rule])];
      used.add(index); continue;
    }
    // An overline: a bar just over the tops of what it covers, with nothing over it.
    const covered = runs.filter(run => center(run) > left && center(run) < end && y >= top(run) - body * .1 && y <= top(run) + run.height * .4);
    // The bar of a root whose tick was not made out is no overline.
    const ticked = drawn.some(path => path[3] >= body * .4 && Math.abs(path[1] - y) <= 1.2 && (Math.abs(path[0] + path[2] - left) <= 1
      || left - path[0] >= 1.5 && left - path[0] <= body * 1.2 && Math.abs(path[0] + path[2] - end) <= 1));
    if (!ticked && covered.length && covered.every(run => within(run, 2)) && centred(covered) && spans(covered)
      && !runs.some(run => !covered.includes(run) && overlap(run) > .5 && bottom(run) <= y + .6 && bottom(run) >= y - body * .9)) {
      runs = [...runs.filter(run => !covered.includes(run)), merged(covered, `\\overline{${layoutLatex(covered, upright)}}`, lineBaseline(covered, runs, Math.max(...covered.map(run => run.y)), body), body, [rule])];
      used.add(index);
    }
    // A root sign drawn whole whose radicand is not made out: its words alone would lose it.
    if (tick && !used.has(index)) { unsettled.push(alone(tick)!); read.add(tick); }
  }
  for (const sign of signs) if (!read.has(sign) && runs.some(run => center(run) > sign[0] && center(run) < sign[0] + sign[2] && run.y > sign[1] && run.y <= sign[1] + sign[3] + body * .4)) unsettled.push(sign);
  // A system: two or more rows stacked right of a "{", around its middle.
  for (const brace of runs.filter(run => run.item.str.trim() === "{")) {
    if (!runs.includes(brace)) continue;
    const from = right(brace), axis = brace.y - body * .25;
    const near = runs.filter(run => run !== brace && run.x >= from - 1 && (run.y - run.height / 2) > brace.y - body * 2.4 && (run.y - run.height / 2) < brace.y + body * 1.4);
    // Rows of full-size type; smaller type raised or lowered in a row is its scripts.
    const full = (run: PdfRun) => !!run.box || run.height >= body * .82;
    const rows: PdfRun[][] = [];
    for (const run of near.filter(full).sort((a, b) => a.y - b.y)) {
      const row = rows.find(line => Math.abs(line[0].y - run.y) <= Math.min(line[0].height, run.height) * .25);
      if (row) row.push(run); else rows.push([run]);
    }
    const stacked = rows.map(row => {
      const sorted = row.sort((a, b) => a.x - b.x), kept: PdfRun[] = [];
      for (const run of sorted) {
        if (!kept.length ? run.x - from > body * .9 : run.x - right(kept.at(-1)!) > body * 1.2) break;
        kept.push(run);
      }
      // The comma after the brace, on the line of its middle row: that row has its own.
      const stop = (run?: PdfRun) => !!run && /^\s*[,.;，．。；]\s*$/.test(run.item.str);
      if (Math.abs((kept[0]?.y ?? 0) - brace.y) < body * .25 && stop(kept.at(-1)) && stop(kept.at(-2))) kept.pop();
      return kept;
    }).filter(row => row.length).sort((a, b) => a[0].y - b[0].y);
    for (const script of near.filter(run => !full(run))) {
      const row = stacked.find(line => script.y > line[0].y - line[0].height * .9 && script.y < line[0].y + line[0].height * .6
        && script.x >= line[0].x - 1 && script.x <= right(line.at(-1)!) + body * .5);
      row?.push(script);
    }
    // The brace's own line goes on past it only where it holds no row of its own.
    const level = stacked.filter(row => Math.abs(row[0].y - brace.y) < body * .25);
    const lines = stacked.length >= 3 ? stacked : stacked.filter(row => !level.includes(row));
    if (lines.length < 2 || !(lines[0][0].y < axis && lines.at(-1)![0].y > axis)) continue;
    if (lines.some((row, at) => at && (row[0].y - lines[at - 1][0].y < body * .8 || row[0].y - lines[at - 1][0].y > body * 2.2))) continue;
    const parts = [brace, ...lines.flat()];
    runs = [...runs.filter(run => !parts.includes(run)), merged(parts, `\\begin{cases}${lines.map(row => layoutLatex(row, upright)).join("\\\\")}\\end{cases}`, brace.y, body)];
  }
  // A tall bracket of an equation font hangs from its own line, above the one it stands in: {1, ½}.
  runs = runs.map(run => {
    if (run.math || run.box || !/^\s*[{}()[\]|]\s*$/.test(run.item.str)) return run;
    if (runs.some(other => other !== run && !/^\s*[{}()[\]|]\s*$/.test(other.item.str) && Math.abs(other.y - run.y) < run.height * .3 && Math.abs(center(other) - center(run)) < run.height * 12)) return run;
    const held = runs.filter(other => other.equation && other.box && other.y > run.y + run.height * .3 && other.y < run.y + run.height * 1.8 && top(other) < run.y + run.height * .3 && Math.abs(center(other) - center(run)) < run.height * 12)
      .sort((a, b) => Math.abs(center(a) - center(run)) - Math.abs(center(b) - center(run)))[0];
    return held ? { ...run, y: held.y, box: { top: top(held), bottom: bottom(held) } } : run;
  });
  return { runs, rules: used, marks, unsettled };
}

/**
 * A tall inline equation may sit on the text baseline with its bottom edge. Use the surrounding
 * words to place it in reading order, keeping its printed bounds for cropping. Attach scripts first.
 */
export function settleRaisedEquations(runs: PdfRun[], body: number): PdfRun[] {
  const words = (run: PdfRun) => !run.math && /[\p{Script=Han}，。；：、．]/u.test(run.item.str);
  const prose = runs.filter(words);
  const moved = new Map<PdfRun, PdfRun>();
  for (const fraction of runs) {
    if (!fraction.equation || !fraction.box || moved.has(fraction)) continue;
    const lines = [...new Set(prose.filter(run => run.y - fraction.y > body * .3 && run.y - fraction.y < body * 1.6
      && Math.abs(run.y - bottom(fraction)) < body * .6).map(run => run.y))];
    // A fraction with words already beside it stays on its own line.
    if (!lines.length || prose.some(run => Math.abs(run.y - fraction.y) < body * .25
      && run.x < right(fraction) + body * 12 && right(run) > fraction.x - body * 12)) continue;
    for (const y of lines.sort((a, b) => Math.abs(a - bottom(fraction)) - Math.abs(b - bottom(fraction)))) {
      const line = runs.filter(run => Math.abs(run.y - y) < body * .15).sort((a, b) => a.x - b.x);
      const before = line.filter(run => center(run) < center(fraction)).at(-1), after = line.find(run => center(run) > center(fraction));
      const from = before ? right(before) - body * .5 : 0, to = after ? after.x + body * .5 : Infinity;
      if (from > fraction.x || to < right(fraction)) continue;
      const own = runs.filter(run => !line.includes(run) && !moved.has(run) && center(run) > from && center(run) < to
        && run.y > top(fraction) - body * .1 && run.y < y + body * .6);
      const left = Math.min(...own.map(run => run.x)), end = Math.max(...own.map(right));
      if (own.some(words) || !(before && left - right(before) < body * 1.5 || after && after.x - end < body * 1.5)) continue;
      // A shorter expression immediately before the separating comma may be raised too.
      const earlier = before ? line.filter(run => center(run) < center(before)).at(-1) : undefined;
      const lone = before && words(before) ? runs.filter(run => !line.includes(run) && !own.includes(run) && !words(run)
        && center(run) < before.x && center(run) > (earlier ? right(earlier) : 0) && y - run.y > 0 && y - run.y < body * .4) : [];
      for (const run of own) moved.set(run, { ...run, y: run.y + y - fraction.y, box: { top: top(run), bottom: bottom(run) } });
      for (const run of lone) moved.set(run, { ...run, y });
      break;
    }
  }
  return moved.size ? runs.map(run => moved.get(run) ?? run) : runs;
}

const MATH_FONT = /math/i, OPTION_LETTER = /^\s*[A-H]\s*[.．、]\s*$/;
/**
 * Runs of one equation printed apart on a line (2𝑥 + 5𝑦 = 8): consecutive runs of an equation font, close together,
 * become one formula where they hold math letters or a rebuilt formula. Digits and signs alone stay text.
 */
export function joinPdfEquations(runs: readonly PdfRun[], fontName: (run: PdfRun) => string, upright: UprightTest): PdfRun[] {
  const rows: PdfRun[][] = [];
  for (const run of [...runs].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.find(line => Math.abs(line[0].y - run.y) <= Math.min(line[0].height, run.height) * .2);
    if (row) row.push(run); else rows.push([run]);
  }
  const mathy = (run: PdfRun) => !!run.math && !run.math.prefix || run.equation || MATH_FONT.test(fontName(run));
  const out: PdfRun[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let group: PdfRun[] = [];
    const flush = () => {
      // An option's letter opens the equation set right after it, and is none of it.
      if (group.length > 1 && !group[0].math && OPTION_LETTER.test(group[0].item.str)) out.push({ ...group.shift()!, equation: false });
      if (group.length > 1 && group.some(run => run.equation || run.math)) {
        const parts = group.flatMap(printedRunParts);
        out.push({ ...group[0], width: right(group.at(-1)!) - group[0].x, math: { prefix: "", latex: layoutLatex(group, upright) }, parts, equation: true,
          box: { top: Math.min(...group.map(top)), bottom: Math.max(...group.map(bottom)) } });
      } else if (group.length === 1 && group[0].equation && !group[0].math) {
        out.push({ ...group[0], math: { prefix: "", latex: layoutLatex(group, upright) } });
      } else out.push(...group);
      group = [];
    };
    for (const run of row) {
      if (mathy(run) && (!group.length || run.x - right(group.at(-1)!) < Math.min(run.height, group.at(-1)!.height) * .5)) { group.push(run); continue; }
      flush();
      if (mathy(run)) group.push(run); else out.push(run);
    }
    flush();
  }
  return out;
}
