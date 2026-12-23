import { XMLValidator } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { imageSvgWithText } from "./svgLabels";

const frame = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><g transform="translate(20 50)">' +
  '<g data-chalklee-math="x^2" data-chalklee-box="16 30 17 12 #123456"><text>x</text><text>2</text></g>' +
  '<text x="78">图一</text></g></svg>';

describe("editable formulas inside diagrams", () => {
  it("uses the original artwork when opening a drawing or editing a different label", () => {
    expect(imageSvgWithText(frame, [{ latex: "x^2" }, "图二"])).toBe(frame.replace("图一", "图二"));
    expect(imageSvgWithText(frame, [{ latex: "" }, "图一"])).toContain('translate(20 50)"><text x="78">图一');
  });

  it.each([["\\sqrt{3}", "<path"], ["\\frac{a}{b}", "<path"], ["\\textcircled{1}", "<circle"],
    ["\\boxed{A}", "<path"], ["\\overgroup{AB}", "<path"], ["\\sout{3}", "<path"], ["y^{2}", ">y</text>"]])(
    "typesets %s in its original frame", (latex, mark) => {
      const changed = imageSvgWithText(frame, [{ latex }, "图一"]);
      expect(XMLValidator.validate(changed)).toBe(true);
      expect(changed).toContain(mark);
      expect(changed).toContain("#123456");
      expect(changed).not.toContain("data-chalklee-math");
      expect(changed).not.toMatch(/NaN|Infinity|>x<\/text>/);
      expect(changed).toContain('<text x="78">图一</text>');
    });

  it("keeps an unfinished expression as escaped text", () => {
    const changed = imageSvgWithText(frame, [{ latex: "\\frac{<g>&" }, "图一"]);
    expect(changed).toContain("\\frac{&lt;g&gt;&amp;");
    expect(XMLValidator.validate(changed)).toBe(true);
  });
});
