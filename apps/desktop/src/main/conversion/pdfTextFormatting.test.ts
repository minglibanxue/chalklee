import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import { restorePdfTextUnderlines, restorePrintedProducts } from "./pdfTextFormatting";
const paragraph = (content: any[]): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id: "p" }, content });
const text = (text: string, ...types: string[]) => ({ type: "text", text, ...(types.length ? { marks: types.map(type => ({ type })) } : {}) });
describe("fractions read from a PDF picture", () => {
  const formula = (latex: string) => ({ type: "mathInline", attrs: { latex } });
  it("keeps the surrounding formula when the printed factors are on the same baseline", () => {
    const stem = formula("g(a)=\\dfrac{5^{a}+3}{7^a-2}+a^2");
    const answer = formula("\\frac{5^a+3}{7^a-2}+\\frac{5^{(1-a)}+3}{7^{(1-a)}-2}");
    restorePrintedProducts([paragraph([stem]), paragraph([answer])], ["5a+3/7a-2", "5a+3/7a-2", "5(1-a)+3/7(1-a)-2"]);
    expect(stem.attrs.latex).toBe("g(a)=\\dfrac{5a+3}{7a-2}+a^2");
    expect(answer.attrs.latex).toBe("\\frac{5a+3}{7a-2}+\\frac{5(1-a)+3}{7(1-a)-2}");
  });
  it("does not guess from a partial match, a single raised term or a different number of copies", () => {
    const raw = "\\frac{5^a}{7^a}+\\frac{5a}{7a}+\\frac{3^x}{4x}+\\frac{2^n}{6^n}";
    const expression = formula(raw);
    restorePrintedProducts([paragraph([expression])], ["5a/7a", "3x/4x", "2n/6m"]);
    expect(expression.attrs.latex).toBe(raw);
  });
});

describe("native underlines on transcribed PDF pages", () => {
  it("restores unique full-line emphasis across runs while preserving OCR text and other formatting", () => {
    const native = [paragraph([text('The "'), text("list", "underline"), text(" "), text("poem", "underline"), text('" has a theme.')])];
    const original = structuredClone(native);
    const target = [paragraph([text('The “list ', "bold"), text('poem” has a theme.')])];
    restorePdfTextUnderlines(target, native);
    expect((target[0] as any).content.map((n: any) => n.text).join("")).toBe('The “list poem” has a theme.');
    expect((target[0] as any).content.find((n: any) => n.text === "list").marks).toEqual([{ type: "bold" }, { type: "underline" }]);
    expect((target[0] as any).content.find((n: any) => n.text === "poem").marks).toEqual([{ type: "underline" }]);
    expect(native).toEqual(original);
    const restored = structuredClone(target);
    restorePdfTextUnderlines(target, native);
    expect(target).toEqual(restored);
  });
  it("does not guess from repeated phrases, changed text, digits or isolated letters touching answer rules", () => {
    const native = [paragraph([text("A "), text("poem", "underline"), text(" has a theme.")]), paragraph([text("This is thei"), text("r", "underline"), text(" answer "), text("3", "underline")])];
    for (const target of [
      [paragraph([text("A poem has a theme. A poem has a theme.")])],
      [paragraph([text("A poem has a theme.")]), paragraph([text("A poem has a theme.")])],
      [paragraph([text("A poem has another theme.")])],
      [paragraph([text("This is their answer 3")])]
    ]) {
      const before = structuredClone(target);
      restorePdfTextUnderlines(target, native);
      expect(target).toEqual(before);
    }
  });
});
