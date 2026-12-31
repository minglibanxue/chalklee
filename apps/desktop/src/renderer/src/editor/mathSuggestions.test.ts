import { describe, expect, it } from "vitest";
import { chalkLeeMathSuggestions, chalkLeeMathSuggestionsAfter, chalkLeeMathTypingHint } from "./mathSuggestions";

const labels = (letters: string) => chalkLeeMathSuggestions(letters).map(({ item, exact }) => `${exact ? "*" : ""}${item.label}`);

describe("names typed in a formula", () => {
  it("lists what pinyin or a LaTeX name spells whole first, then what it begins", () => {
    expect(labels("pingxing")).toEqual(["*平行", "平行四边形"]);
    expect(labels("pi")[0]).toBe("*圆周率");
    expect(labels("ping")).toContain("平行");
    expect(labels("sqrt")).toEqual(["*根号"]);
    expect(labels("dang")).toEqual(["*当"]);
  });

  it("offers printable blanks by name, with both rows retained inside one brace", () => {
    const first = (name: string) => chalkLeeMathSuggestions(name)[0].item;
    const line = first("tiankong");
    expect(first("hengxian")).toEqual(line);
    expect(first("tiankongxian")).toEqual(line);
    expect(line.latex).toBe("\\underline{\\qquad\\qquad}");
    expect(first("lianghangtiankong").latex).toBe("\\begin{cases}" + line.latex + "\\\\" + line.latex + "\\end{cases}");
  });

  it("leaves single letters, capitals and two-letter products alone", () => {
    expect(labels("p")).toEqual([]);
    expect(labels("AB")).toEqual([]);
    expect(labels("mn")).toEqual([]);
    expect(labels("ab")).toEqual([]);
    expect(labels("co")).toEqual([]);
    expect(labels("abc")).toEqual([]);
  });

  it("finds a name typed right after a letter", () => {
    const afterX = chalkLeeMathSuggestionsAfter("xpi");
    expect([afterX.skip, afterX.items[0].item.label, afterX.items[0].exact]).toEqual([1, "圆周率", true]);
    expect(chalkLeeMathSuggestionsAfter("pingxing").skip).toBe(0);
    expect(chalkLeeMathSuggestionsAfter("xy")).toEqual({ skip: 0, items: [] });
  });

  it("tells how a button's symbol or structure is typed", () => {
    expect(["\\frac{#0}{#?}", "#0^{#?}", "\\le", "\\times", "\\sqrt{#0}", "\\angle", "^{\\circ}", "\\overrightarrow{#0}", "\\int_{#?}^{#?}"].map(latex => chalkLeeMathTypingHint(latex)))
      .toEqual(["/", "^", "<=", "*", "sqrt", "jiao", "du", "xiangliang", "jifen"]);
    // Two names for one mark: each button tells its own.
    expect(chalkLeeMathTypingHint("\\uparrow", "气体")).toBe("qiti");
    expect(chalkLeeMathTypingHint("\\uparrow", "向上")).toBe("xiangshang");
  });
});
