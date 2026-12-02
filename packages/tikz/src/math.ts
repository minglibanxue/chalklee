import { TikzError } from "./error";

/** TeX points per unit. */
export const UNITS: Record<string, number> = { pt: 1, cm: 28.45274, mm: 2.845274, in: 72.27, bp: 1.00375, pc: 12, dd: 1.07, sp: 1 / 65536 };

export interface Quantity {
  value: number;
  /** A length in points rather than a plain number. */
  unit: boolean;
  /** PGF writes these without decimals. */
  whole: boolean;
}

const degrees = (radians: number) => radians * 180 / Math.PI;
const radians = (angle: number) => angle * Math.PI / 180;
/** Sine and cosine in degrees, exact where the exact value is 0 or ±1. */
export const sind = (angle: number) => { const a = ((angle % 360) + 360) % 360; return a % 180 === 0 ? 0 : a === 90 ? 1 : a === 270 ? -1 : Math.sin(radians(a)); };
export const cosd = (angle: number) => sind(angle + 90);

const FUNCTIONS: Record<string, { args: number; whole?: boolean; run(...args: number[]): number }> = {
  sin: { args: 1, run: sind }, cos: { args: 1, run: cosd }, tan: { args: 1, run: a => sind(a) / cosd(a) },
  asin: { args: 1, run: a => degrees(Math.asin(a)) }, acos: { args: 1, run: a => degrees(Math.acos(a)) }, atan: { args: 1, run: a => degrees(Math.atan(a)) },
  atan2: { args: 2, run: (y, x) => degrees(Math.atan2(y, x)) }, sqrt: { args: 1, run: Math.sqrt }, pow: { args: 2, run: Math.pow }, exp: { args: 1, run: Math.exp },
  ln: { args: 1, run: Math.log }, log10: { args: 1, run: Math.log10 }, log2: { args: 1, run: Math.log2 }, abs: { args: 1, run: Math.abs }, veclen: { args: 2, run: Math.hypot },
  min: { args: -1, run: Math.min }, max: { args: -1, run: Math.max }, mod: { args: 2, run: (a, b) => a % b }, Mod: { args: 2, run: (a, b) => ((a % b) + b) % b },
  div: { args: 2, whole: true, run: (a, b) => Math.trunc(a / b) }, int: { args: 1, whole: true, run: Math.trunc }, floor: { args: 1, run: Math.floor }, ceil: { args: 1, run: Math.ceil },
  round: { args: 1, run: a => Math.sign(a) * Math.round(Math.abs(a)) }, frac: { args: 1, run: a => a - Math.trunc(a) }, sign: { args: 1, run: Math.sign },
  deg: { args: 1, run: degrees }, rad: { args: 1, run: radians }, ifthenelse: { args: 3, run: (a, b, c) => a ? b : c },
  iseven: { args: 1, whole: true, run: a => Number(a % 2 === 0) }, isodd: { args: 1, whole: true, run: a => Number(Math.abs(a % 2) === 1) }
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  "==": (a, b) => a === b, "!=": (a, b) => a !== b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b, "<": (a, b) => a < b, ">": (a, b) => a > b
};

/** Evaluates a PGF math expression. `em` is the size of the text around it, for the units em and ex. */
export function evaluate(source: string, em: number): Quantity {
  const tokens = source.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[A-Za-z][A-Za-z0-9]*|&&|\|\||[=!<>]=|\S/g) ?? [];
  const fail = (): never => { throw new TikzError(`算不出“${source.trim()}”。`); };
  let at = 0, depth = 0;
  const take = (token: string) => tokens[at] === token && ++at > 0;
  const number = (value: number, unit = false, whole = false): Quantity => ({ value, unit, whole });

  const choice = (): Quantity => {
    if (++depth > 60) fail();
    let value = either();
    if (take("?")) { const yes = choice(); if (!take(":")) fail(); const no = choice(); value = value.value ? yes : no; }
    depth--;
    return value;
  };
  const either = (): Quantity => { let a = both(); while (take("||")) { const b = both(); a = number(Number(!!a.value || !!b.value), false, true); } return a; };
  const both = (): Quantity => { let a = compare(); while (take("&&")) { const b = compare(); a = number(Number(!!a.value && !!b.value), false, true); } return a; };
  const compare = (): Quantity => {
    let a = sum();
    while (Object.hasOwn(COMPARE, tokens[at] ?? "")) { const test = COMPARE[tokens[at++]]; a = number(Number(test(a.value, sum().value)), false, true); }
    return a;
  };
  const sum = (): Quantity => {
    let a = product();
    for (;;) {
      if (take("+")) { const b = product(); a = number(a.value + b.value, a.unit || b.unit); }
      else if (take("-")) { const b = product(); a = number(a.value - b.value, a.unit || b.unit); }
      else return a;
    }
  };
  const product = (): Quantity => {
    let a = signed();
    for (;;) {
      if (take("*")) { const b = signed(); a = number(a.value * b.value, a.unit || b.unit); }
      else if (take("/")) { const b = signed(); if (!b.value) fail(); a = number(a.value / b.value, a.unit || b.unit); }
      else if (take("r")) a = number(degrees(a.value));
      else return a;
    }
  };
  const signed = (): Quantity => {
    if (++depth > 60) fail();
    const value = take("-") ? ((a: Quantity) => number(-a.value, a.unit))(signed())
      : take("+") ? signed()
      : take("!") ? number(Number(!signed().value), false, true)
      : power();
    depth--;
    return value;
  };
  const power = (): Quantity => {
    let a = primary();
    while (take("^")) { const negative = take("-"), b = primary(); a = number(Math.pow(a.value, negative ? -b.value : b.value)); }
    return a;
  };
  const primary = (): Quantity => {
    const token = tokens[at++];
    if (token === undefined) return fail();
    let value: Quantity;
    if (token === "(" || token === "{") { value = choice(); if (!take(token === "(" ? ")" : "}")) fail(); }
    else if (/^[\d.]/.test(token)) value = number(Number(token));
    else if (Object.hasOwn(FUNCTIONS, token)) {
      const { args: count, whole, run } = FUNCTIONS[token], args: Quantity[] = [];
      if (take("(")) { do args.push(choice()); while (take(",")); if (!take(")")) fail(); }
      else if (count === 1) args.push(primary());
      if (count >= 0 ? args.length !== count : !args.length) fail();
      value = number(run(...args.map(arg => arg.value)), token !== "veclen" && args.some(arg => arg.unit) && /^(min|max|abs)$/.test(token) || token === "veclen" && args.some(arg => arg.unit), whole);
    } else if (Object.hasOwn(CONSTANTS, token)) value = number(CONSTANTS[token]);
    else return fail();
    const unit = tokens[at];
    if (unit === "em" || unit === "ex") { at++; return number(value.value * em * (unit === "em" ? 1 : 0.430554), true); }
    if (unit !== undefined && Object.hasOwn(UNITS, unit)) { at++; return number(value.value * UNITS[unit], true); }
    return value;
  };

  const result = choice();
  if (at !== tokens.length || !Number.isFinite(result.value)) fail();
  return result;
}

/** How PGF writes a result into a macro: up to five decimals, with at least one unless it is a whole-number result. */
export function formatResult(source: string, result: Quantity): string {
  const plain = /^\(*\s*(\d+(?:\.\d+)?)\s*\)*$/.exec(source.trim());
  if (plain) return plain[1];
  const text = String(Number(result.value.toFixed(5)) || 0);
  return result.whole || text.includes(".") ? text : `${text}.0`;
}
