import { describe, expect, it } from "vitest";
import { chalkLeeSvgText, chalkLeeSvgTextRuns, chalkLeeSvgWithText } from "./svgText";

const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20">'
  + '<defs><text x="2">unused</text></defs><path d="M1 1L3 3"/>'
  + '<g transform="scale(1)"><text x="10" y="10" data-label="a > b">甲&amp;乙<tspan dy="2">&#x3C;2&#62;</tspan>尾</text></g>'
  + '<text> </text><text x="14" y="20">&#x1F35C;</text></svg>';

describe("text in a static drawing", () => {
  it("locates only the visible text, in order, without reserializing XML", () => {
    const runs = chalkLeeSvgTextRuns(drawing);
    expect(runs.map(r => [r.element, r.text])).toEqual([[1, "甲&乙"], [1, "<2>"], [1, "尾"], [3, "🍜"]]);
    expect(runs.map(r => drawing.slice(r.from, r.to))).toEqual(["甲&amp;乙", "&#x3C;2&#62;", "尾", "&#x1F35C;"]);
    expect(chalkLeeSvgWithText(drawing, chalkLeeSvgText(drawing))).toBe(drawing);
  });

  it("escapes inserted text, allows a blank and preserves unchanged characters and graphics", () => {
    const labels = ["班级</text>&", "<2>", "", "考号"];
    const result = chalkLeeSvgWithText(drawing, labels);
    expect(result).toBe(drawing.replace("甲&amp;乙", "班级&lt;/text&gt;&amp;").replace("尾", "").replace("&#x1F35C;", "考号"));
    expect(() => chalkLeeSvgWithText(drawing, labels.slice(1))).toThrow("不匹配");
  });

  it("treats a formula as one expression and leaves its paths untouched until edited", () => {
    const formula = '<g data-chalklee-math="\\frac{a}{b}&lt;1" data-chalklee-box="10 25.5 9 9 #223344">' +
      '<g><text>a</text></g><path d="M0 0H8"/><text>b</text><text>&lt;1</text></g>';
    const svg = "<svg><text>甲</text>" + formula + "<text>乙</text></svg>";
    const labels = ["甲", { latex: "\\frac{a}{b}<1" }, "乙"];
    expect(chalkLeeSvgText(svg)).toEqual(labels);
    expect(chalkLeeSvgWithText(svg, labels, () => "unexpected")).toBe(svg);
    expect(chalkLeeSvgWithText(svg, ["甲", { latex: "a<&b" }, "乙"])).toBe(
      svg.replace(formula, '<text font-size="10" fill="#223344">a&lt;&amp;b</text>'));
    expect(() => chalkLeeSvgWithText(svg, ["甲", "a", "乙"])).toThrow("不匹配");
  });

  it.each(["<script/>", '<image href="file:///etc/host"/>', '<g onclick="foo()"/>', "<animate/>", "<text>missing", "<defs>"])
    ("keeps unsafe or incomplete markup out of editable drawings (%s)", extra => {
      const bad = drawing.replace("</svg>", extra + "</svg>");
      expect(chalkLeeSvgText(bad)).toEqual([]);
      expect(() => chalkLeeSvgWithText(bad, ["x"])).toThrow();
    });
});
