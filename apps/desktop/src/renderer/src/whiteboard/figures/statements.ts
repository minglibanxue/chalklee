import { ExpressionReader, FigureError, IncompleteFormula, isRelation, namesIn, RELATIONS, tokensOf, type Expr, type Token } from "./expression";

export type Relation = "<" | "<=" | ">" | ">=" | "!=";
/** A chain such as 0 ≤ x < 2. */
export interface Condition { parts: Expr[]; relations: Relation[] }
export interface Piece { body: Expr; conditions: Condition[] }
export interface PlacedPoint { name?: string; x: Expr; y: Expr }

export type Statement =
  /** y as a function of x, or with `of: "y"` x as one of y; more than one piece for a function in pieces. */
  | { kind: "function"; name?: string; of: "x" | "y"; pieces: Piece[] }
  | { kind: "equation"; left: Expr; right: Expr; conditions: Condition[] }
  | { kind: "points"; points: PlacedPoint[] }
  /** On a number line: where any of the conditions holds. */
  | { kind: "ranges"; any: Condition[][] }
  | { kind: "numbers"; numbers: { name?: string; at: Expr }[] };

const OPENING = new Set(["(", "[", "{", "\\{", "absopen"]), CLOSING = new Set([")", "]", "}", "\\}", "absclose"]);

/** Tokens parted at signs that stand in no bracket. */
function parted(tokens: readonly Token[], at: (token: Token) => boolean): { parts: Token[][]; signs: Token[] } {
  const parts: Token[][] = [[]], signs: Token[] = [];
  let depth = 0;
  for (const token of tokens) {
    if (token.type !== "letter" && OPENING.has(token.text)) depth++;
    if (token.type !== "letter" && CLOSING.has(token.text)) depth--;
    if (!depth && at(token)) { parts.push([]); signs.push(token); } else parts[parts.length - 1].push(token);
  }
  return { parts, signs };
}

const isComma = ({ type, text }: Token) => type === "sign" && (text === "," || text === ";" || text === "且");
/** `\{0\le x\le2\}` or `(0\le x\le2)` written after a formula. */
function endingBracket(tokens: Token[]): { before: Token[]; inside: Token[] } | null {
  const last = tokens[tokens.length - 1];
  if (!last || last.type === "letter" || ![")", "\\}", "]"].includes(last.text)) return null;
  let depth = 0;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const { type, text } = tokens[i];
    if (type === "letter") continue;
    if (CLOSING.has(text)) depth++;
    else if (OPENING.has(text) && !--depth) return i ? { before: tokens.slice(0, i), inside: tokens.slice(i + 1, -1) } : null;
  }
  return null;
}

class RowReader {
  constructor(private readonly functions: ReadonlySet<string>) {}

  expression(tokens: readonly Token[]) { return new ExpressionReader([...tokens], this.functions).read(); }

  condition(tokens: readonly Token[]): Condition {
    const { parts, signs } = parted(tokens, isRelation), relations = signs.map(({ text }) => RELATIONS[text]);
    if (!relations.length) throw new IncompleteFormula("范围要写成 0≤x≤2 这样");
    if (relations.some(relation => relation === "=")) throw new FigureError("范围里不能写等号");
    const expressions = parts.map(part => this.expression(part));
    return { parts: expressions, relations: relations as Relation[] };
  }

  conditions(tokens: readonly Token[]): Condition[] { return parted(tokens, isComma).parts.filter(part => part.length).map(part => this.condition(part)); }

  /** A formula and the conditions after it, behind a comma or in a bracket. */
  withConditions(tokens: Token[]): { formula: Token[]; conditions: Condition[] } {
    const [first, ...rest] = parted(tokens, isComma).parts, conditions: Condition[] = [];
    let formula = first;
    for (let bracket = endingBracket(formula); bracket && bracket.inside.some(isRelation); bracket = endingBracket(formula)) {
      conditions.unshift(...this.conditions(bracket.inside));
      formula = bracket.before;
    }
    for (const part of rest) if (part.length) {
      const bracket = endingBracket([{ type: "sign", text: "" }, ...part]);
      conditions.push(...bracket && bracket.before.length === 1 && bracket.inside.some(isRelation) ? this.conditions(bracket.inside) : [this.condition(part)]);
    }
    return { formula, conditions };
  }
}

const isLetter = (token: Token | undefined, text?: string) => token?.type === "letter" && (text === undefined || token.text === text);
/** `f(x)` on the left of a definition. */
const definedName = (tokens: readonly Token[]) => tokens.length === 4 && isLetter(tokens[0]) && !["x", "y", "e"].includes(tokens[0].text) && tokens[1].text === "(" && isLetter(tokens[2], "x") && tokens[3].text === ")" ? tokens[0].text : null;

/** The name of the function a row defines, read before the rows are, as rows may use each other. */
export function functionNamed(latex: string): string | null {
  return definedName(parted(tokensOf(latex), ({ text }) => text === "=").parts[0] ?? []);
}

/** The name a point starts with, as A, A₁ or P′, and what is left. */
function pointName(tokens: Token[]): { name?: string; rest: Token[] } {
  if (!isLetter(tokens[0]) || !/^[A-Z]$/.test(tokens[0].text)) return { rest: tokens };
  let name = tokens[0].text, at = 1;
  if (tokens[at]?.text === "_") {
    at++;
    if (tokens[at]?.text === "{") { const close = tokens.findIndex((token, i) => i > at && token.text === "}"); name += `_{${tokens.slice(at + 1, close).map(({ text }) => text).join("")}}`; at = close + 1; }
    else { name += `_${tokens[at]?.text ?? ""}`; at++; }
  }
  while (tokens[at]?.text === "'") { name += "'"; at++; }
  if (tokens[at]?.text === "=" || tokens[at]?.text === ":") at++;
  return { name, rest: tokens.slice(at) };
}

/** `(1,2)`, alone or after a name. */
function readPoint(reader: RowReader, tokens: Token[]): PlacedPoint | null {
  const { name, rest } = pointName(tokens);
  if (rest[0]?.text !== "(" || rest[rest.length - 1]?.text !== ")") return null;
  const { parts } = parted(rest.slice(1, -1), ({ text }) => text === "," || text === ";");
  if (parts.length !== 2) return null;
  // The first bracket closes at the end: (1,2) and not (x+1)(x-2).
  let depth = 0;
  for (let i = 0; i < rest.length; i++) { if (rest[i].text === "(") depth++; if (rest[i].text === ")" && !--depth && i < rest.length - 1) return null; }
  return { ...(name ? { name } : {}), x: reader.expression(parts[0]), y: reader.expression(parts[1]) };
}

const dependsOn = (expr: Expr, functions: ReadonlySet<string>) => namesIn(expr, new Map([...functions].map(name => [name, { op: "number", value: 0 } as Expr])));

/** Rows of a function in pieces, `\begin{cases} … \end{cases}`, as [formula, condition] each. */
function casesIn(latex: string): { before: string; rows: string[] } | null {
  const found = /^([\s\S]*?)\\(?:left\s*\\\{\s*\\)?begin\{(?:cases|dcases|array|matrix)\}(?:\{[lcr]*\})?([\s\S]*?)\\end\{(?:cases|dcases|array|matrix)\}(?:\\right\s*\.)?\s*$/.exec(latex.trim());
  return found && { before: found[1], rows: found[2].split(/\\\\(?:\[[^\]]*\])?/).map(row => row.replace(/&/g, " , ").trim()).filter(row => row.replace(/\\placeholder(?:\[[^\]]*\])?\{[^{}]*\}|[\s,]/g, "")) };
}

/** What a row of a coordinate system says. Throws a FigureError that tells the teacher what to change. */
export function readRow(latex: string, functions: ReadonlySet<string> = new Set()): Statement {
  const reader = new RowReader(functions), cases = casesIn(latex);
  if (cases) {
    const before = tokensOf(cases.before), sides = parted(before, ({ text }) => text === "=").parts, left = sides[0] ?? [];
    const name = definedName(left);
    if (before.length && !(sides.length === 2 && !sides[1].length && (name || left.length === 1 && isLetter(left[0], "y")))) throw new FigureError("分段函数要写成 y={… 或 f(x)={…");
    const pieces = cases.rows.map((row): Piece => { const { formula, conditions } = reader.withConditions(tokensOf(row)); return { body: reader.expression(formula), conditions }; });
    if (!pieces.length) throw new IncompleteFormula();
    return { kind: "function", ...(name ? { name } : {}), of: "x", pieces };
  }

  const tokens = tokensOf(latex);
  if (!tokens.length) throw new IncompleteFormula();
  // Points: (1,2), A(1,2) and several after each other.
  const listed = parted(tokens, isComma).parts, points = listed.map(part => part.length ? readPoint(reader, part) : null);
  if (points.length && points.every(point => point)) return { kind: "points", points: points as PlacedPoint[] };

  const { formula, conditions } = reader.withConditions(tokens), { parts: sides, signs } = parted(formula, isRelation);
  if (signs.some(({ text }) => RELATIONS[text] !== "=")) throw new FigureError("暂时画不了不等式，请写成等式");
  if (sides.length > 2) throw new FigureError("一行只能写一个等号");
  if (sides.length === 1) {
    const body = reader.expression(formula), names = dependsOn(body, functions);
    if (names.has("y")) throw new IncompleteFormula("还少一个等号");
    return { kind: "function", of: "x", pieces: [{ body, conditions }] };
  }
  const [left, right] = sides, name = definedName(left);
  if (!left.length || !right.length) throw new IncompleteFormula();
  if (name) {
    const body = reader.expression(right);
    if (dependsOn(body, functions).has("y")) throw new FigureError(`${name}(x) 里只能有 x`);
    return { kind: "function", name, of: "x", pieces: [{ body, conditions }] };
  }
  const a = reader.expression(left), b = reader.expression(right), inA = dependsOn(a, functions), inB = dependsOn(b, functions);
  const alone = (expr: Expr, letter: string) => expr.op === "name" && expr.name === letter;
  if (alone(a, "y") && !inB.has("y")) return { kind: "function", of: "x", pieces: [{ body: b, conditions }] };
  if (alone(b, "y") && !inA.has("y")) return { kind: "function", of: "x", pieces: [{ body: a, conditions }] };
  if (alone(a, "x") && !inB.has("x")) return { kind: "function", of: "y", pieces: [{ body: b, conditions }] };
  if (alone(b, "x") && !inA.has("x")) return { kind: "function", of: "y", pieces: [{ body: a, conditions }] };
  if (![...inA, ...inB].some(letter => letter === "x" || letter === "y")) {
    throw new FigureError(a.op === "name" ? `式子里用到 ${a.name} 后，可以拖动滑块改它的值` : "式子里没有 x 或 y");
  }
  return { kind: "equation", left: a, right: b, conditions };
}

/** What a row of a number line says: 2, A=3, x>2, -1≤x<3, x²-2x>0; with commas between several, or 或. */
export function readLineRow(latex: string): Statement {
  const reader = new RowReader(new Set()), tokens = tokensOf(latex);
  if (!tokens.length) throw new IncompleteFormula();
  const listed = parted(tokens, token => isComma(token) && token.text !== "且" || token.text === "或").parts.filter(part => part.length);
  const readCondition = (part: Token[]): Condition[] => parted(part, ({ text }) => text === "且").parts.map(one => {
    const condition = reader.condition(one);
    for (const side of condition.parts) if (dependsOn(side, new Set()).has("y")) throw new FigureError("数轴上只用 x");
    if (!condition.parts.some(side => dependsOn(side, new Set()).has("x"))) throw new FigureError("不等式里要有 x");
    return condition;
  });
  if (listed.some(part => part.some(token => isRelation(token) && RELATIONS[token.text] !== "="))) return { kind: "ranges", any: listed.map(readCondition) };
  return {
    kind: "numbers",
    numbers: listed.map(part => {
      const { parts } = parted(part, ({ text }) => text === "=");
      if (parts.length > 2) throw new FigureError("一行只能写一个等号");
      if (parts.length === 2 && isLetter(parts[0][0], "x") && parts[0].length === 1) return { at: constant(reader.expression(parts[1])) };
      const { name, rest } = pointName(part);
      if (name && rest.length) return { name, at: constant(reader.expression(rest[0].text === "(" ? rest.slice(1, -1) : rest)) };
      if (parts.length === 2) throw new FigureError("点要写成 A=3 这样");
      const at = constant(reader.expression(part));
      return { ...(at.op === "name" ? { name: at.name } : {}), at };
    })
  };
}

function constant(expr: Expr): Expr {
  const names = namesIn(expr);
  if (names.has("x") || names.has("y")) throw new FigureError("要写成具体的数，或者写成不等式");
  return expr;
}
