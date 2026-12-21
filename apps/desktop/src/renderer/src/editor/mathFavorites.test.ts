import { describe, expect, it } from "vitest";
import { CHALKLEE_MATH_FAVORITES_KEY, CHALKLEE_MATH_FAVORITES_LIMIT, keepMathFavorite, readMathFavorites, writeMathFavorites } from "./mathFavorites";

const memory = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
};

describe("formulas kept at hand", () => {
  it("keeps the latest first and each formula once", () => {
    expect(keepMathFavorite(["a^2", "b^2"], "b^2")).toEqual(["b^2", "a^2"]);
    expect(keepMathFavorite(["a^2"], "  ")).toEqual(["a^2"]);
    const many = Array.from({ length: CHALKLEE_MATH_FAVORITES_LIMIT }, (_, index) => `x_{${index}}`);
    expect(keepMathFavorite(many, "y")).toHaveLength(CHALKLEE_MATH_FAVORITES_LIMIT);
  });

  it("reads back what was kept and ignores anything else", () => {
    const store = memory();
    writeMathFavorites(["\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}"], store);
    expect(readMathFavorites(store)).toEqual(["\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}"]);
    store.setItem(CHALKLEE_MATH_FAVORITES_KEY, "{broken");
    expect(readMathFavorites(store)).toEqual([]);
    store.setItem(CHALKLEE_MATH_FAVORITES_KEY, JSON.stringify(["x", 3, ""]));
    expect(readMathFavorites(store)).toEqual(["x"]);
  });
});
