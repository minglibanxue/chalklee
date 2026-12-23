import { describe, expect, it } from "vitest";
import { equationBlank, equationBlankWidth } from "./equationBlank";
import { mathLabel } from "./mathLabel";

const marks = { rule: true, thick: false, triangle: false };
const styles = { fonts: new Map(), palette: [], theme: "#111" };
const field = { width: 4, step: .5, padding: .5, color: "#123456", marks };

describe("answer fields inside formulas", () => {
  it("takes the larger of the minimum and padded content before rounding to a step", () => {
    expect(equationBlankWidth("4 0.5 0.5", .5)).toBeCloseTo(4.1);
    expect(equationBlankWidth("4 0.5 0.5", 3)).toBeCloseTo(4.1);
    expect(equationBlankWidth("4 0.5 0.5", 3.1)).toBeCloseTo(4.6);
    expect(equationBlankWidth("4 0.5 0", 3.1)).toBeCloseTo(4.2);
  });

  it("centres the answer on a coloured rule in a diagram", () => {
    const ml = equationBlank(field, "<mrow><mn>7</mn></mrow>");
    const measured = mathLabel(ml, 100, "#222", styles);
    expect(measured.width).toBeCloseTo(420);
    expect(measured.svg).toContain('fill="#123456"');
    expect(measured.svg).toContain(">7<");
  });

  it("omits the hidden answer, draws only enabled marks, and escapes literal delimiters", () => {
    const hidden = { ...field, hidden: true, marks: { ...marks, rule: false, triangle: true }, markerColor: "#654321" };
    const ml = equationBlank(hidden, "<mn>12345</mn>");
    const measured = mathLabel(ml, 100, "#222", styles);
    expect(measured.width).toBeCloseTo(420);
    expect(ml).not.toContain("12345");
    expect(measured.svg).toContain('fill="#654321"');
    expect(measured.svg).not.toContain("#123456");
    const grouped = equationBlank({ ...hidden, prefix: "<(", suffix: ")&" }, "");
    expect(grouped).toContain("&lt;(");
    expect(grouped).toContain(")&amp;");
  });
});
