/**
 * Reads formulas as teachers write them, in the LaTeX of the math field, into something that can be worked out.
 * Nothing is run as code.
 */
export type Expr =
  | { op: "number"; value: number }
  | { op: "name"; name: string }
  | { op: "add" | "subtract" | "multiply" | "divide" | "power"; a: Expr; b: Expr }
  | { op: "negate"; a: Expr }
  | { op: "call"; run: keyof typeof CALLS; a: Expr }
  | { op: "log"; base: Expr; a: Expr }
  | { op: "root"; degree: Expr; a: Expr }
  /** A function named in another row, such as f(x + 1). */
  | { op: "use"; name: string; a: Expr };

/** What is wrong with a row, in words for the teacher. */
export class FigureError extends Error {}

/** The teacher can finish this formula by filling a box or writing the next part. */
export class IncompleteFormula extends FigureError {
  constructor(message = "还没有写完") { super(message); }
}

const CALLS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, cot: (a: number) => 1 / Math.tan(a), arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  ln: Math.log, lg: Math.log10, exp: Math.exp, abs: Math.abs
};

export type Token = { type: "number" | "letter" | "command" | "sign"; text: string };

const PLAIN: Record<string, string> = {
  "（": "(", "）": ")", "［": "[", "］": "]", "｛": "\\{", "｝": "\\}", "，": ",", "、": ",", "；": ";", "：": ":", "＝": "=", "＋": "+", "－": "-", "−": "-", "–": "-", "—": "-", "｜": "|",
  "＜": "<", "＞": ">", "≤": "\\le ", "≥": "\\ge ", "≠": "\\ne ", "×": "\\times ", "÷": "\\div ", "·": "\\cdot ", "π": "\\pi ", "²": "^2", "³": "^3", "∞": "\\infty ", "°": "^{\\circ}"
};
const SAME: Record<string, string> = {
  dfrac: "frac", tfrac: "frac", cfrac: "frac", leq: "le", leqslant: "le", geq: "ge", geqslant: "ge", neq: "ne", lt: "<", gt: ">", ast: "times", exponentialE: "e", lvert: "|", rvert: "|", vert: "|", mid: "|",
  lbrace: "{", rbrace: "}", lparen: "(", rparen: ")", degree: "circ", phi: "varphi", epsilon: "varepsilon"
};
/** Spacing and sizes, which mean nothing. */
const SILENT = new Set(["left", "right", "mleft", "mright", "big", "Big", "bigl", "bigr", "Bigl", "Bigr", "quad", "qquad", "displaystyle", "textstyle", "limits", "nolimits", "strut"]);
const WORDS = ["arcsin", "arccos", "arctan", "sin", "cos", "tan", "cot", "exp", "log", "ln", "lg", "sqrt", "abs", "pi"];

/** `\left|` and `\right|` say which way a bar faces; plain bars do not. */
export function tokensOf(latex: string): Token[] {
  const source = latex.replace(/\\(?:left|mleft)\s*(?:\||\\vert|\\lvert)/g, "\\absopen ").replace(/\\(?:right|mright)\s*(?:\||\\vert|\\rvert)/g, "\\absclose ")
    .replace(/\\(?:operatorname|mathrm|mathit|mathsf|text|textrm)\s*\*?\{([^{}]*)\}/g, (_, words: string) => ` ${words} `)
    .replace(/\\placeholder(?:\[[^\]]*\])?\{[^{}]*\}/g, "\\empty ")
    .replace(/[（）［］｛｝，、；：＝＋－−–—｜＜＞≤≥≠×÷·π²³∞°]/g, sign => PLAIN[sign]);
  const tokens: Token[] = [];
  for (let at = 0; at < source.length;) {
    const rest = source.slice(at), number = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(rest)?.[0];
    if (number) { tokens.push({ type: "number", text: number }); at += number.length; continue; }
    const command = /^\\([A-Za-z]+)/.exec(rest);
    if (command) {
      at += command[0].length;
      const name = SAME[command[1]] ?? command[1];
      if (SILENT.has(name)) continue;
      tokens.push(name === "e" ? { type: "letter", text: "e" } : name.length === 1 ? { type: "sign", text: name === "{" || name === "}" ? `\\${name}` : name } : { type: "command", text: name });
      continue;
    }
    const escaped = /^\\([{}|\\])/.exec(rest);
    if (escaped) { tokens.push({ type: "sign", text: escaped[1] === "|" ? "|" : `\\${escaped[1]}` }); at += 2; continue; }
    // Thin spaces: \, \; \: \! and "\ ".
    if (/^\\./.test(rest)) { at += 2; continue; }
    const word = WORDS.find(name => rest.startsWith(name));
    if (word) { tokens.push({ type: "command", text: word }); at += word.length; continue; }
    const char = rest[0];
    at++;
    if (/\s|~/.test(char)) continue;
    tokens.push({ type: /[A-Za-zα-ωΑ-Ω]/.test(char) ? "letter" : "sign", text: char });
  }
  return tokens;
}

/** Greek letters that stand for a value; π is a number. */
const GREEK = new Set(["alpha", "beta", "gamma", "delta", "varepsilon", "zeta", "eta", "theta", "lambda", "mu", "rho", "sigma", "tau", "varphi", "omega", "Delta", "Omega"]);
export const RELATIONS: Record<string, "<" | "<=" | ">" | ">=" | "!=" | "="> = { "<": "<", ">": ">", le: "<=", ge: ">=", ne: "!=", "=": "=" };
export const isRelation = (token: Token | undefined) => Boolean(token && Object.hasOwn(RELATIONS, token.text));

const number = (value: number): Expr => ({ op: "number", value });

export class ExpressionReader {
  private at = 0;
  /** Bars opened and not closed yet. */
  private bars = 0;

  constructor(private readonly tokens: readonly Token[], private readonly functions: ReadonlySet<string> = new Set()) {}

  /** All of it as one expression. */
  read(): Expr {
    if (!this.tokens.length) throw new IncompleteFormula();
    const found = this.sum();
    if (this.at < this.tokens.length) throw new FigureError(this.peek()?.text === ")" ? "多了一个右括号" : `看不懂“${shown(this.peek()!)}”`);
    return found;
  }

  private peek(ahead = 0): Token | undefined { return this.tokens[this.at + ahead]; }
  private is(...texts: string[]) { const token = this.peek(); return Boolean(token && token.type !== "letter" && texts.includes(token.text)); }
  private take(text: string) { if (!this.is(text)) return false; this.at++; return true; }
  private expect(text: string) {
    if (this.take(text)) return;
    const next = this.peek();
    if (!next) throw new IncompleteFormula(text === ")" ? "少了一个右括号" : undefined);
    throw new FigureError(`“${shown(next)}”前面少了“${text}”`);
  }

  private sum(): Expr {
    let found: Expr;
    if (this.take("-")) found = { op: "negate", a: this.product() };
    else { this.take("+"); found = this.product(); }
    for (;;) {
      if (this.take("+")) found = { op: "add", a: found, b: this.product() };
      else if (this.take("-")) found = { op: "subtract", a: found, b: this.product() };
      else return found;
    }
  }

  private product(): Expr {
    let found = this.factor();
    for (;;) {
      if (this.is("times", "cdot", "*")) { this.at++; found = { op: "multiply", a: found, b: this.signed() }; }
      else if (this.is("div", "/")) { this.at++; found = { op: "divide", a: found, b: this.signed() }; }
      else if (this.startsFactor()) found = { op: "multiply", a: found, b: this.factor() };
      else return found;
    }
  }

  private signed(): Expr { return this.take("-") ? { op: "negate", a: this.factor() } : this.factor(); }

  private startsFactor() {
    const token = this.peek();
    if (!token) return false;
    if (token.type === "number" || token.type === "letter") return true;
    if (token.text === "|") return !this.bars;
    return ["(", "[", "{", "absopen", "frac", "sqrt", "log", "pi", "empty"].includes(token.text) || Object.hasOwn(CALLS, token.text) || GREEK.has(token.text);
  }

  private factor(): Expr {
    let found = this.primary();
    while (this.is("^")) {
      this.at++;
      if (this.take("circ")) { found = { op: "multiply", a: found, b: number(Math.PI / 180) }; continue; }
      if (this.is("{") && this.peek(1)?.text === "circ") { this.at += 2; this.expect("}"); found = { op: "multiply", a: found, b: number(Math.PI / 180) }; continue; }
      found = { op: "power", a: found, b: this.box() };
    }
    return found;
  }

  /** What stands in a raised, lowered or other box: a group, or only one sign without braces. */
  private box(): Expr {
    if (this.take("{")) {
      if (this.is("}")) throw new IncompleteFormula();
      const outer = this.bars;
      this.bars = 0;
      const found = this.sum();
      this.bars = outer;
      this.expect("}");
      return found;
    }
    const token = this.peek();
    if (token?.type === "number" && /^\d{2,}/.test(token.text)) {
      // Without braces only the first digit is in the box: x^23 is x² times 3.
      const rest = token.text.slice(1);
      (this.tokens as Token[]).splice(this.at, 1, { type: "number", text: token.text[0] }, { type: "number", text: rest });
    }
    if (this.is("-")) { this.at++; return { op: "negate", a: this.box() }; }
    return this.primary();
  }

  private group(close: string): Expr {
    const outer = this.bars;
    this.bars = 0;
    const found = this.sum();
    this.bars = outer;
    this.expect(close);
    return found;
  }

  private primary(): Expr {
    const token = this.peek();
    if (!token || token.text === "empty") throw new IncompleteFormula();
    this.at++;
    if (token.type === "number") return number(Number(token.text));
    if (token.type === "letter" || GREEK.has(token.text)) return this.letter(token.text);
    switch (token.text) {
      case "(": return this.group(")");
      case "[": return this.group("]");
      case "{": return this.group("}");
      case "absopen": return { op: "call", run: "abs", a: this.group("absclose") };
      case "|": {
        const outer = this.bars;
        this.bars = 1;
        const inside = this.sum();
        this.bars = outer;
        this.expect("|");
        return { op: "call", run: "abs", a: inside };
      }
      case "pi": return number(Math.PI);
      case "infty": throw new FigureError("∞ 不能参加计算");
      case "frac": { const above = this.box(); return { op: "divide", a: above, b: this.box() }; }
      case "sqrt": {
        const degree = this.take("[") ? this.group("]") : null;
        const inside = this.box();
        return degree ? { op: "root", degree, a: inside } : { op: "root", degree: number(2), a: inside };
      }
      case "log": {
        if (!this.take("_")) throw new FigureError("log 要写底数，或者写成 lg、ln");
        const base = this.box(), power = this.take("^") ? this.box() : null, found: Expr = { op: "log", base, a: this.argument() };
        return power ? { op: "power", a: found, b: power } : found;
      }
      case "'": throw new FigureError("暂时不能写导数");
    }
    if (Object.hasOwn(CALLS, token.text)) {
      const run = token.text as keyof typeof CALLS, power = this.take("^") ? this.box() : null, found: Expr = { op: "call", run, a: this.argument() };
      return power ? { op: "power", a: found, b: power } : found;
    }
    if (["+", "-", "=", ")", "}", "]", "^", "_", ",", "|", "absclose", "times", "cdot", "div", "/"].includes(token.text) || isRelation(token)) throw new IncompleteFormula();
    throw new FigureError(`看不懂“${shown(token)}”`);
  }

  private letter(name: string): Expr {
    if (name === "e" && !this.is("_")) return number(Math.E);
    if (this.is("_")) { this.at++; return { op: "name", name: `${name}_${this.index()}` }; }
    if (this.is("(") && /^[A-Za-z]$/.test(name) && (this.functions.has(name) || name === "f" || name === "g")) {
      if (!this.functions.has(name)) throw new FigureError(`还没有写 ${name}(x) 是什么`);
      this.at++;
      return { op: "use", name, a: this.group(")") };
    }
    return { op: "name", name };
  }

  private index(): string {
    if (!this.take("{")) { const token = this.peek(); if (!token) throw new IncompleteFormula(); this.at++; return token.text; }
    let index = "";
    while (this.peek() && !this.is("}")) index += this.tokens[this.at++].text;
    this.expect("}");
    return index;
  }

  /** What sin, ln and the like apply to: a bracket, or all that is multiplied on, as in sin 2x, up to the next function. */
  private argument(): Expr {
    if (this.take("(")) return this.group(")");
    if (this.is("absopen", "|") && !(this.is("|") && this.bars)) return this.factor();
    if (!this.startsFactor()) throw new IncompleteFormula();
    if (this.startsFunction()) return this.factor();
    let found = this.factor();
    while (this.startsFactor() && !this.startsFunction()) found = { op: "multiply", a: found, b: this.factor() };
    return found;
  }

  private startsFunction() { const token = this.peek(); return token?.type === "command" && (token.text === "log" || Object.hasOwn(CALLS, token.text)); }
}

const SHOWN: Record<string, string> = { le: "≤", ge: "≥", ne: "≠", times: "×", cdot: "·", div: "÷", absopen: "|", absclose: "|" };
const shown = ({ text }: Token) => SHOWN[text] ?? text;

/** The letters an expression depends on, x and y among them. */
export function namesIn(expr: Expr, functions: ReadonlyMap<string, Expr> = new Map(), found = new Set<string>(), used = new Set<string>()): Set<string> {
  if (expr.op === "name") { found.add(expr.name); return found; }
  if (expr.op === "use") {
    namesIn(expr.a, functions, found, used);
    const body = functions.get(expr.name);
    if (body && !used.has(expr.name)) for (const name of namesIn(body, functions, new Set(), new Set([...used, expr.name]))) if (name !== "x") found.add(name);
    return found;
  }
  if ("a" in expr) namesIn(expr.a, functions, found, used);
  if ("b" in expr) namesIn(expr.b, functions, found, used);
  if (expr.op === "log") namesIn(expr.base, functions, found, used);
  if (expr.op === "root") namesIn(expr.degree, functions, found, used);
  return found;
}

/** Visits every part. */
export function eachPart(expr: Expr, visit: (part: Expr) => void) {
  visit(expr);
  if ("a" in expr) eachPart(expr.a, visit);
  if ("b" in expr) eachPart(expr.b, visit);
  if (expr.op === "log") eachPart(expr.base, visit);
  if (expr.op === "root") eachPart(expr.degree, visit);
}

export type Worked = (x: number, y: number) => number;
export interface Meanings {
  params: Readonly<Record<string, number>>;
  functions: ReadonlyMap<string, Expr>;
}

/** Powers and roots of negative numbers where the root is odd, as x^(1/3) is drawn on both sides. */
function realPower(base: number, exponent: number): number {
  if (base >= 0 || Number.isInteger(exponent)) return base ** exponent;
  for (let q = 3; q < 100; q += 2) {
    const p = Math.round(exponent * q);
    if (Math.abs(p / q - exponent) < 1e-12) return (p % 2 ? -1 : 1) * Math.abs(base) ** exponent;
  }
  return NaN;
}

export function worked(expr: Expr, meanings: Meanings, depth = 0): Worked {
  if (depth > 12) throw new FigureError("函数不能用自己来定义");
  const of = (part: Expr) => worked(part, meanings, depth);
  switch (expr.op) {
    case "number": { const { value } = expr; return () => value; }
    case "name": {
      if (expr.name === "x") return x => x;
      if (expr.name === "y") return (_, y) => y;
      const value = meanings.params[expr.name] ?? NaN;
      return () => value;
    }
    case "negate": { const a = of(expr.a); return (x, y) => -a(x, y); }
    case "add": { const a = of(expr.a), b = of(expr.b); return (x, y) => a(x, y) + b(x, y); }
    case "subtract": { const a = of(expr.a), b = of(expr.b); return (x, y) => a(x, y) - b(x, y); }
    case "multiply": { const a = of(expr.a), b = of(expr.b); return (x, y) => a(x, y) * b(x, y); }
    case "divide": { const a = of(expr.a), b = of(expr.b); return (x, y) => a(x, y) / b(x, y); }
    case "power": {
      const a = of(expr.a), b = of(expr.b), names = namesIn(expr.b, meanings.functions);
      if (names.has("x") || names.has("y")) return (x, y) => { const base = a(x, y); return base < 0 ? NaN : base ** b(x, y); };
      const exponent = b(NaN, NaN);
      if (exponent === 2) return (x, y) => { const base = a(x, y); return base * base; };
      return (x, y) => realPower(a(x, y), exponent);
    }
    case "root": {
      const a = of(expr.a), degree = of(expr.degree);
      return (x, y) => { const n = degree(x, y), base = a(x, y); return n === 2 ? Math.sqrt(base) : n === 3 ? Math.cbrt(base) : base < 0 && Math.abs(n % 2) === 1 ? -(Math.abs(base) ** (1 / n)) : base ** (1 / n); };
    }
    case "log": { const base = of(expr.base), a = of(expr.a); return (x, y) => { const b = base(x, y); return b > 0 && b !== 1 ? Math.log(a(x, y)) / Math.log(b) : NaN; }; }
    case "call": { const run = CALLS[expr.run], a = of(expr.a); return (x, y) => run(a(x, y)); }
    case "use": {
      const body = meanings.functions.get(expr.name);
      if (!body) throw new FigureError(`还没有写 ${expr.name}(x) 是什么`);
      const inner = of(expr.a), outer = worked(body, meanings, depth + 1);
      return (x, y) => outer(inner(x, y), NaN);
    }
  }
}
