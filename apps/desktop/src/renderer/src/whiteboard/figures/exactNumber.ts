const near = (a: number, b: number) => Math.abs(a - b) < 1e-7 * Math.max(1, Math.abs(b));
const divisor = (a: number, b: number): number => b ? divisor(b, a % b) : Math.abs(a);

function fraction(above: string, below: number, minus: boolean) { return `${minus ? "-" : ""}${below === 1 ? above : `\\frac{${above}}{${below}}`}`; }

/** p/q in lowest terms, or null. */
function ratioOf(value: number, most: number): [number, number] | null {
  for (let q = 1; q <= most; q++) { const p = Math.round(value * q); if (near(value * q, p)) { const by = divisor(p, q) || 1; return [p / by, q / by]; } }
  return null;
}

/** The number as a teacher writes it: whole, a short decimal, a fraction, with a root or π; null when it is none of these. */
export function exactLatex(value: number, pi = false): string | null {
  if (!Number.isFinite(value)) return null;
  if (Math.abs(value) < 1e-9) return "0";
  if (near(value, Math.round(value)) && Math.abs(value) < 1e9) return String(Math.round(value));
  if (pi) {
    const part = ratioOf(value / Math.PI, 12);
    if (part && Math.abs(part[0]) < 1000) { const p = Math.abs(part[0]); return fraction(`${p === 1 ? "" : p}\\pi`, part[1], value < 0); }
  }
  if (near(value * 10, Math.round(value * 10)) && Math.abs(value) < 1e6) { const half = ratioOf(value, 9); return half && half[1] <= 9 && half[1] !== 5 ? fraction(String(Math.abs(half[0])), half[1], value < 0) : String(Math.round(value * 10) / 10); }
  const ratio = ratioOf(value, 24);
  if (ratio && Math.abs(ratio[0]) < 1000) return fraction(String(Math.abs(ratio[0])), ratio[1], value < 0);
  if (near(value * 100, Math.round(value * 100)) && Math.abs(value) < 1e6) return String(Math.round(value * 100) / 100);
  if (Math.abs(value) > 1000) return null;
  // (p + k√r) / q, with r free of squares.
  for (let q = 1; q <= 6; q++) for (let r = 2; r <= 47; r++) {
    if (r % 4 === 0 || r % 9 === 0 || r % 25 === 0) continue;
    for (let k = 1; k <= 6; k++) for (const sign of [1, -1]) {
      if (divisor(k, q) > 1 && q > 1 && k % q === 0) continue;
      const p = value * q - sign * k * Math.sqrt(r), whole = Math.round(p);
      if (Math.abs(p - whole) > 1e-7 * Math.max(1, Math.abs(value)) || Math.abs(whole) > 60) continue;
      if (divisor(divisor(whole, k), q) > 1) continue;
      const root = `${k === 1 ? "" : k}\\sqrt{${r}}`;
      if (!whole) return fraction(root, q, sign < 0);
      return fraction(`${whole}${sign > 0 ? "+" : "-"}${root}`, q, false);
    }
  }
  return null;
}

/** With ≈ where the number can only be rounded. */
export function numberLatex(value: number, pi = false): string {
  return exactLatex(value, pi) ?? `\\approx ${rounded(value)}`;
}

export const rounded = (value: number) => Math.abs(value) >= 1000 ? String(Math.round(value)) : String(Number(value.toFixed(2)));

export function placeLatex([x, y]: readonly [number, number], pi = false): string {
  const a = exactLatex(x, pi), b = exactLatex(y);
  const [open, close] = a?.includes("\\frac") || b?.includes("\\frac") ? ["\\left(", "\\right)"] : ["(", ")"];
  return `${a && b ? "" : "\\approx "}${open}${a ?? rounded(x)},\\,${b ?? rounded(y)}${close}`;
}
